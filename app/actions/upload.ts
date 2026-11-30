'use server';
import { createClient } from '@/lib/supabase/server';
import { ai } from '@/lib/gemini';
import { chunkText } from '@/lib/chunking';
import { getFriendlyErrorMessage } from '@/lib/errorHandler';
import { revalidatePath } from 'next/cache';

const MAX_FILE_SIZE = 3 * 1024 * 1024; // 3 MB
const EMBEDDING_MODEL = 'gemini-embedding-001';
const STORAGE_BUCKET = 'documents';

// Allowed file extensions (secondary check; content signature is primary)
const ALLOWED_EXTENSIONS = ['.pdf', '.txt', '.md'];

function ensureDomMatrixForPdfParse() {
  if (typeof globalThis.DOMMatrix === 'undefined') {
    (globalThis as unknown as Record<string, unknown>).DOMMatrix = class DOMMatrix {};
  }
}

/**
 * Validates actual file content signatures to prevent MIME type spoofing.
 * PDF: checks for %PDF- magic header bytes
 * TXT/MD: validates UTF-8 decodability
 */
function validateFileContent(fileName: string, arrayBuffer: ArrayBuffer): void {
  const ext = fileName.toLowerCase().slice(fileName.lastIndexOf('.'));
  if (!ALLOWED_EXTENSIONS.includes(ext)) {
    throw new Error('Unsupported file format. Only .txt, .pdf, and .md files are supported.');
  }

  const bytes = new Uint8Array(arrayBuffer);

  if (ext === '.pdf') {
    // PDF magic header: %PDF-
    const pdfHeader = new TextDecoder().decode(bytes.slice(0, 5));
    if (pdfHeader !== '%PDF-') {
      throw new Error('Invalid PDF file: missing PDF header signature.');
    }
  } else if (ext === '.txt' || ext === '.md') {
    // Validate UTF-8 decodability
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new Error('Invalid text file: content is not valid UTF-8.');
    }
  }
}

// 1. Upload files (insert records into documents table and bucket)
export async function uploadDocument(
  prevState: { success: boolean; message: string } | null,
  formData: FormData
) {
  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return { success: false, message: 'Unauthorized. Please log in.' };
  }
  const userId = user.id;

  let uploadedStoragePath: string | null = null;
  try {
    const file = formData.get('file') as File;
    if (!file || file.size === 0) {
      return { success: false, message: 'No file provided.' };
    }
    if (file.size > MAX_FILE_SIZE) {
      throw new Error('File size exceeds the 3MB limit. Please upload a smaller file.');
    }

    // Read file content as ArrayBuffer for content-signature validation
    const arrayBuffer = await file.arrayBuffer();

    // Validate actual file content (not just client-provided MIME type / extension)
    validateFileContent(file.name, arrayBuffer);

    // 2. Read file content based on its type (PDF or TXT) and extract raw text with parser
    let rawText = '';

    const fileExt = file.name.toLowerCase().slice(file.name.lastIndexOf('.'));
    if (fileExt === '.pdf') {
      ensureDomMatrixForPdfParse();
      const { PDFParse } = await import('pdf-parse');
      const parser = new PDFParse({ data: new Uint8Array(arrayBuffer.slice(0)) });
      try {
        const result = await parser.getText();
        rawText = result.text;
      } finally {
        await parser.destroy();
      }
    } else if (fileExt === '.txt' || fileExt === '.md') {
      rawText = Buffer.from(arrayBuffer).toString('utf-8');
    } else {
      throw new Error('Unsupported file format. Only .txt, .pdf, and .md files are supported.');
    }

    if (!rawText.trim()) throw new Error('File content is empty');

    // 3. upload file to supabase bucket
    const storageExt = file.name.split('.').pop() ?? '';
    const uniqueFileName = `${userId}/${Date.now()}_${Math.random().toString(36).substring(2, 9)}.${storageExt}`;
    const { data: storageData, error: storageError } = await supabase.storage
      .from(STORAGE_BUCKET)
      .upload(uniqueFileName, arrayBuffer.slice(0), {
        contentType: file.type,
        upsert: false,
      });

    if (storageError || !storageData)
      throw new Error(`Failed to create document record: ${storageError?.message}`);
    uploadedStoragePath = storageData.path;

    // 3. write data into documents table
    const { data: docData, error: docError } = await supabase
      .from('documents')
      .insert({
        user_id: userId,
        title: file.name,
        file_path: uploadedStoragePath,
        raw_text: rawText,
        status: 'pending',
      })
      .select()
      .single();

    if (docError || !docData)
      throw new Error(`Failed to create document record: ${docError?.message}`);

    revalidatePath('/documents');

    return {
      success: true,
      documentId: docData.id,
      message: 'File uploaded successfully!',
    };
  } catch (error) {
    console.error('Upload Error:', error);
    if (uploadedStoragePath) {
      await supabase.storage.from(STORAGE_BUCKET).remove([uploadedStoragePath]);
    }
    return {
      success: false,
      message: getFriendlyErrorMessage(error),
    };
  }
}

// 2. Chunking and embedding (read raw_text in documents table)
export async function buildDocumentIndex(documentId: string) {
  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return { success: false, message: 'Unauthorized. Please log in.' };
  }

  try {
    const { data: doc, error: fetchError } = await supabase
      .from('documents')
      .select('id, title, raw_text, user_id')
      .eq('id', documentId)
      .single();

    if (fetchError || !doc || !doc.raw_text) {
      throw new Error('Document not found or access denied.');
    }

    if (doc.user_id !== user.id) {
      throw new Error('Unauthorized: document ownership mismatch.');
    }

    // Chunking and embedding (synchronous, so failures are reported to the user)
    const chunks = chunkText(doc.raw_text, 1500, 150);
    if (chunks.length === 0) throw new Error('No chunks were created from the document content.');

    // Generate embeddings in batches to avoid Gemini Free Tier Rate Limit (100 req/min)
    const rows = [];

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];

      const embeddingResponse = await ai.models.embedContent({
        model: EMBEDDING_MODEL,
        contents: chunk.content,
        config: {
          outputDimensionality: 768,
          taskType: 'RETRIEVAL_DOCUMENT',
        },
      });

      const embeddingVector = embeddingResponse.embeddings?.[0]?.values;
      if (!embeddingVector) throw new Error(`Embedding failed for chunk ${chunk.chunkIndex}`);

      // Prepare the row for insertion
      rows.push({
        document_id: doc.id,
        content: chunk.content,
        embedding: JSON.stringify(embeddingVector),
        metadata: { chunkIndex: chunk.chunkIndex, fileName: doc.title },
      });

      // pause between each chunk
      if (i < chunks.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
    }

    // Insert all chunks into `document_chunks` table
    if (rows.length > 0) {
      const { error: insertError } = await supabase.from('document_chunks').insert(rows);
      if (insertError) {
        throw new Error(`Failed to insert document chunks: ${insertError.message}`);
      }
    }

    // update status to 'completed'
    const { error: updateError } = await supabase
      .from('documents')
      .update({ status: 'completed' })
      .eq('id', doc.id);

    if (updateError) throw new Error(`Failed to update document status: ${updateError.message}`);
    revalidatePath('/documents');

    return { success: true, message: 'Your file has been read through!' };
  } catch (error) {
    console.error('Build Index Error: ', error);
    await supabase.from('documents').update({ status: 'failed' }).eq('id', documentId);
    return { success: false, message: getFriendlyErrorMessage(error) };
  }
}

// 3. Secure document deletion (server-side ownership verification)
export async function deleteDocuments(documentIds: string[]) {
  const supabase = await createClient();

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return { success: false, message: 'Unauthorized. Please log in.' };
  }

  const userId = user.id;

  if (!documentIds || documentIds.length === 0) {
    return { success: false, message: 'No documents specified for deletion.' };
  }

  try {
    // 1. Fetch target documents to verify ownership and get file paths
    const { data: docs, error: fetchError } = await supabase
      .from('documents')
      .select('id, user_id, file_path')
      .in('id', documentIds);

    if (fetchError) {
      throw new Error('Failed to fetch documents for deletion.');
    }

    if (!docs || docs.length === 0) {
      return { success: false, message: 'No documents found.' };
    }

    // 2. Verify every requested document belongs to the authenticated user
    const unauthorizedDocs = docs.filter((doc) => doc.user_id !== userId);
    if (unauthorizedDocs.length > 0) {
      return {
        success: false,
        message: 'Unauthorized: one or more documents do not belong to you.',
      };
    }

    // 3. Delete storage files for documents that have a file_path
    const filePaths = docs.filter((doc) => doc.file_path).map((doc) => doc.file_path as string);

    if (filePaths.length > 0) {
      const { error: storageError } = await supabase.storage.from(STORAGE_BUCKET).remove(filePaths);

      if (storageError) {
        console.error('Storage deletion error:', storageError);
        // Continue with DB deletion even if storage deletion partially fails
      }
    }

    // 4. Delete database records (cascade deletes document_chunks via FK ON DELETE CASCADE)
    const { error: deleteError } = await supabase
      .from('documents')
      .delete()
      .in('id', documentIds)
      .eq('user_id', userId); // Additional safety: RLS + explicit eq filter

    if (deleteError) {
      throw new Error('Failed to delete document records.');
    }

    revalidatePath('/documents');

    return {
      success: true,
      message: `${documentIds.length} document(s) deleted successfully.`,
    };
  } catch (error) {
    console.error('Delete Documents Error:', error);
    return {
      success: false,
      message: getFriendlyErrorMessage(error),
    };
  }
}
