import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';

export interface TextChunk {
  chunk_index: number;
  title: string;
  content: string;
  content_hash: string;
}

export interface ChunkingOptions {
  targetChars?: number;
  maxChars?: number;
  overlapRatio?: number;
}

const DEFAULT_TARGET_CHARS = 1000; // ~300-350 tokens tiếng Việt
const DEFAULT_MAX_CHARS = 1400;    // ~450-500 tokens tiếng Việt
const DEFAULT_OVERLAP_RATIO = 0.14; // 14% overlap (nằm trong khoảng 10-15%)

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Chuẩn hóa vector về độ dài đơn vị L2 (||v|| = 1).
 * Giúp tích vô hướng bằng đúng Cosine Similarity và loại bỏ sai số độ lớn.
 */
export function l2Normalize(vector: number[]): number[] {
  let normSq = 0;
  for (let i = 0; i < vector.length; i += 1) {
    const v = Number(vector[i]);
    if (!Number.isFinite(v)) {
      throw new Error('Vector embedding chứa giá trị không hợp lệ (NaN/Infinity)');
    }
    normSq += v * v;
  }
  const norm = Math.sqrt(normSq);
  if (norm <= 0) {
    throw new Error('Vector embedding có chuẩn L2 bằng 0');
  }
  return vector.map((v) => v / norm);
}

/**
 * Tính Cosine Similarity trực tiếp trong JS (dùng cho unit test và kiểm chứng chéo với SQL).
 */
export function computeCosineSimilarity(a: number[], b: number[]): number | null {
  if (!a.length || a.length !== b.length) return null;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return null;
  return dot / denom;
}

function splitLongParagraph(paragraph: string, maxChars: number): string[] {
  if (paragraph.length <= maxChars) return [paragraph];
  const sentences = paragraph
    .split(/(?<=[.!?。\n])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (sentences.length <= 1) {
    // Không có dấu ngắt câu -> cắt theo ranh giới từ
    const words = paragraph.split(/\s+/);
    const parts: string[] = [];
    let current = '';
    for (const w of words) {
      if (current && current.length + 1 + w.length > maxChars) {
        parts.push(current);
        current = w;
      } else {
        current = current ? `${current} ${w}` : w;
      }
    }
    if (current) parts.push(current);
    return parts;
  }

  const parts: string[] = [];
  let current = '';
  for (const s of sentences) {
    if (current && current.length + 1 + s.length > maxChars) {
      parts.push(current);
      current = s;
    } else {
      current = current ? `${current} ${s}` : s;
    }
  }
  if (current) parts.push(current);
  return parts;
}

/**
 * Cắt bài viết tri thức theo đoạn/tiêu đề với overlap 10-15%,
 * luôn gắn [Tiêu đề bài] vào đầu mỗi chunk và tạo SHA-256 content_hash (chuẩn NFC).
 */
export function chunkKnowledgeArticle(
  rawTitle: string,
  rawContent: string,
  options: ChunkingOptions = {},
): TextChunk[] {
  const title = rawTitle.trim().normalize('NFC').slice(0, 255) || 'Tài liệu hỗ trợ';
  const normalized = rawContent
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .normalize('NFC');

  if (!normalized) return [];

  const targetChars = options.targetChars ?? DEFAULT_TARGET_CHARS;
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;
  const overlapRatio = Math.min(Math.max(options.overlapRatio ?? DEFAULT_OVERLAP_RATIO, 0.05), 0.25);

  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .flatMap((p) => splitLongParagraph(p, maxChars));

  const bodyChunks: string[] = [];
  let buffer = '';

  for (const para of paragraphs) {
    const isHeading = /^#{1,4}\s+/.test(para);
    if (buffer && (isHeading || buffer.length + 2 + para.length > targetChars)) {
      bodyChunks.push(buffer.trim());
      const overlapLen = Math.floor(buffer.length * overlapRatio);
      let tail = overlapLen > 0 ? buffer.slice(-overlapLen).trim() : '';
      // Cắt tới ranh giới từ gần nhất để không gãy chữ tiếng Việt
      const firstSpace = tail.indexOf(' ');
      if (firstSpace > 0 && firstSpace < tail.length - 10) {
        tail = tail.slice(firstSpace + 1).trim();
      }
      buffer = tail && !isHeading ? `${tail}\n${para}` : para;
    } else {
      buffer = buffer ? `${buffer}\n\n${para}` : para;
    }
  }

  if (buffer.trim()) {
    bodyChunks.push(buffer.trim());
  }

  return bodyChunks.map((body, idx) => {
    const content = `[${title}]\n${body}`.normalize('NFC');
    return {
      chunk_index: idx,
      title,
      content,
      content_hash: sha256Hex(content),
    };
  });
}

function decodePdfLiteralString(raw: string): string {
  return raw
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\');
}

function extractTextFromPdfBuffer(buffer: Buffer): string {
  const latin = buffer.toString('latin1');
  const pieces: string[] = [];

  const collectFromStream = (streamText: string) => {
    const tjMatches = streamText.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g);
    for (const m of tjMatches) {
      const decoded = decodePdfLiteralString(m[1]).trim();
      if (decoded) pieces.push(decoded);
    }
    const tjArrMatches = streamText.matchAll(/\[([\s\S]*?)\]\s*TJ/g);
    for (const m of tjArrMatches) {
      const inner = [...m[1].matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g)]
        .map((x) => decodePdfLiteralString(x[1]))
        .join('');
      if (inner.trim()) pieces.push(inner.trim());
    }
  };

  // Thử giải nén từng stream FlateDecode trong PDF
  let cursor = 0;
  while (cursor < latin.length) {
    const startIdx = latin.indexOf('stream', cursor);
    if (startIdx < 0) break;
    let dataStart = startIdx + 6;
    if (latin[dataStart] === '\r' && latin[dataStart + 1] === '\n') dataStart += 2;
    else if (latin[dataStart] === '\n') dataStart += 1;
    const endIdx = latin.indexOf('endstream', dataStart);
    if (endIdx < 0) break;

    const rawStream = buffer.subarray(dataStart, endIdx);
    try {
      const inflated = inflateSync(rawStream).toString('utf8');
      collectFromStream(inflated);
    } catch {
      collectFromStream(rawStream.toString('utf8'));
    }
    cursor = endIdx + 9;
  }

  if (pieces.length === 0) {
    collectFromStream(latin);
  }

  return pieces
    .join('\n')
    .replace(/[^\p{L}\p{N}\p{P}\p{Zs}\n]/gu, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .normalize('NFC');
}

/**
 * Trích xuất văn bản sạch từ file tải lên (.txt, .md, .pdf).
 */
export function extractTextFromUploadedDocument(
  filename: string,
  mimeType: string,
  buffer: Buffer,
): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.pdf') || mimeType === 'application/pdf') {
    const text = extractTextFromPdfBuffer(buffer);
    if (text.length < 20) {
      throw new Error(
        'Không thể trích xuất đủ văn bản từ file PDF này (có thể là PDF dạng ảnh scan). Vui lòng dùng file PDF chứa text, .md hoặc .txt.',
      );
    }
    return text;
  }
  if (
    lower.endsWith('.txt') ||
    lower.endsWith('.md') ||
    lower.endsWith('.markdown') ||
    mimeType.startsWith('text/')
  ) {
    return buffer.toString('utf8').trim().normalize('NFC');
  }
  throw new Error('Định dạng file chưa được hỗ trợ. Vui lòng tải lên file .txt, .md hoặc .pdf.');
}
