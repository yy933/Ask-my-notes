import { extractText, getDocumentProxy } from 'unpdf';

export async function extractTextFromFile(
  fileName: string,
  arrayBuffer: ArrayBuffer
): Promise<string> {
  const ext = fileName.toLowerCase().slice(fileName.lastIndexOf('.'));

  if (ext === '.txt' || ext === '.md') {
    return Buffer.from(arrayBuffer).toString('utf-8');
  }

  if (ext === '.pdf') {
    const pdf = await getDocumentProxy(new Uint8Array(arrayBuffer.slice(0)));
    try {
      const { text } = await extractText(pdf, { mergePages: true });
      return Array.isArray(text) ? text.join('\n') : text;
    } finally {
      await pdf.cleanup();
    }
  }

  throw new Error('Unsupported file format. Only .txt, .pdf, and .md files are supported.');
}
