import { describe, it, expect } from 'vitest';
import { extractTextFromFile } from '@/lib/extract-text';

// Unit tests for text extraction. They run the real parser on small in-memory files,
// so they need no network, no keys, and no fixture files.

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function textBuffer(text: string): ArrayBuffer {
  return toArrayBuffer(new TextEncoder().encode(text));
}

// Builds a minimal one-page PDF that contains `text`, with a correct cross-reference table.
function makePdf(text: string): ArrayBuffer {
  const stream = `BT /F1 18 Tf 20 70 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  return textBuffer(pdf);
}

describe('extractTextFromFile', () => {
  it('returns the content of a .txt file', async () => {
    await expect(extractTextFromFile('notes.txt', textBuffer('hello world'))).resolves.toBe(
      'hello world'
    );
  });

  it('returns the content of a .md file', async () => {
    await expect(extractTextFromFile('notes.md', textBuffer('# Title\n\nbody'))).resolves.toBe(
      '# Title\n\nbody'
    );
  });

  it('keeps non-ASCII text intact', async () => {
    await expect(extractTextFromFile('notes.txt', textBuffer('你好，筆記'))).resolves.toBe(
      '你好，筆記'
    );
  });

  it('treats the file extension case-insensitively', async () => {
    await expect(extractTextFromFile('NOTES.TXT', textBuffer('upper case'))).resolves.toBe(
      'upper case'
    );
  });

  it('extracts the text of a PDF', async () => {
    const text = await extractTextFromFile('paper.pdf', makePdf('Hello PDF'));

    expect(text).toContain('Hello PDF');
  });

  it('rejects a PDF whose content cannot be parsed', async () => {
    const broken = textBuffer('%PDF-1.4 this is not a real pdf body');

    await expect(extractTextFromFile('broken.pdf', broken)).rejects.toThrow();
  });

  it('rejects an unsupported file extension', async () => {
    await expect(extractTextFromFile('tool.exe', textBuffer('MZ'))).rejects.toThrow(
      'Unsupported file format'
    );
  });
});
