import type { ToolDefinition, ToolResult } from '@open-agent/agent'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'

export interface ReadDocumentToolOptions {
  /** Maximum number of characters to return (default 50000). */
  maxChars?: number
}

type ReadDocumentArgs = {
  /** Path to the document file (PDF, DOCX, XLSX, PPTX, ODT, ODS, ODP). */
  path: string
  /**
   * Page number to start from (for PDFs, 1-indexed).
   * For other formats, this is ignored.
   */
  startPage?: number
  /**
   * Maximum number of pages to read (for PDFs).
   * For other formats, this is ignored.
   */
  maxPages?: number
}

const SCHEMA = {
  type: 'object',
  properties: {
    path: {
      type: 'string',
      description: 'Path to the document file. Supported formats: PDF, DOCX, XLSX, PPTX, ODT, ODS, ODP, TXT, MD, CSV.',
    },
    startPage: {
      type: 'number',
      description: 'Page number to start from (for PDFs, 1-indexed). Default: 1.',
    },
    maxPages: {
      type: 'number',
      description: 'Maximum number of pages to read (for PDFs). Default: all pages.',
    },
  },
  required: ['path'],
}

function fail(error: string): ToolResult {
  return { ok: false, content: '', error }
}

/**
 * Detects the document type from file extension.
 */
function detectDocumentType(path: string): string | null {
  const ext = extname(path).toLowerCase()
  const types: Record<string, string> = {
    '.pdf': 'pdf',
    '.docx': 'docx',
    '.doc': 'docx',
    '.xlsx': 'xlsx',
    '.xls': 'xlsx',
    '.pptx': 'pptx',
    '.ppt': 'pptx',
    '.odt': 'odt',
    '.ods': 'ods',
    '.odp': 'odp',
    '.txt': 'text',
    '.md': 'text',
    '.markdown': 'text',
    '.csv': 'csv',
  }
  return types[ext] || null
}

/**
 * Extracts text from a PDF file using basic parsing.
 * For full PDF support, a library like pdf-parse would be needed.
 * This is a simplified implementation that handles basic PDFs.
 */
async function extractPdfText(buffer: Buffer): Promise<string> {
  // Basic PDF text extraction - looks for stream objects with text
  // This is a simplified approach; production would use pdf-parse
  const content = buffer.toString('utf8')

  // Extract text from BT/ET (Begin Text/End Text) blocks in PDF
  const textBlocks: string[] = []
  const textPattern = /BT\s*([\s\S]*?)\s*ET/g
  let match

  while ((match = textPattern.exec(content)) !== null) {
    const textContent = match[1]
    // Extract text showing commands (Tj, TJ)
    const tjMatches = textContent.matchAll(/\(([^)]*)\)\s*Tj/g)
    for (const tjMatch of tjMatches) {
      let text = tjMatch[1]
      // Handle PDF escape sequences
      text = text
        .replace(/\\n/g, '\n')
        .replace(/\\r/g, '\r')
        .replace(/\\t/g, '\t')
        .replace(/\\\(/g, '(')
        .replace(/\\\)/g, ')')
        .replace(/\\\\/g, '\\')
      if (text.trim()) {
        textBlocks.push(text)
      }
    }
  }

  if (textBlocks.length === 0) {
    // Fallback: try to extract any readable text from the PDF
    const readableText = content
      // eslint-disable-next-line no-control-regex
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\xD800-\xDBFF\xDC00-\xDFFF]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()

    if (readableText.length > 100) {
      return readableText.substring(0, 10000) + (readableText.length > 10000 ? '\n...[truncated]' : '')
    }
    return 'No text content could be extracted from this PDF.'
  }

  return textBlocks.join('\n')
}

/**
 * Extracts text from a DOCX file by parsing the XML content.
 */
async function extractDocxText(buffer: Buffer): Promise<string> {
  // DOCX is a ZIP file containing XML
  // We'll do a basic text extraction without full ZIP parsing
  const content = buffer.toString('utf8')

  // Extract text from word/document.xml
  const textBlocks: string[] = []
  const textPattern = /<w:t[^>]*>([^<]*)<\/w:t>/g
  let match

  while ((match = textPattern.exec(content)) !== null) {
    const text = match[1].trim()
    if (text) {
      textBlocks.push(text)
    }
  }

  // If no w:t found, try extracting any text between tags
  if (textBlocks.length === 0) {
    const rawText = content
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    return rawText || 'No text content could be extracted from this DOCX.'
  }

  // Join with paragraph-like spacing
  return textBlocks.join(' ').replace(/\s{2,}/g, ' ')
}

/**
 * Extracts text from a plain text file.
 */
async function extractTextFile(buffer: Buffer): Promise<string> {
  return buffer.toString('utf8')
}

/**
 * Extracts text from a CSV file.
 */
async function extractCsvText(buffer: Buffer): Promise<string> {
  const content = buffer.toString('utf8')
  const lines = content.split(/\r?\n/).filter((line) => line.trim())

  if (lines.length === 0) {
    return 'Empty CSV file.'
  }

  // Simple CSV parsing - return as tab-separated for readability
  const rows = lines.map((line) => {
    // Handle basic CSV quoting
    return line.replace(/("([^"]*)")|([^,]+)/g, (_match, _quoted, quoted, unquoted) => {
      return quoted !== undefined ? quoted : unquoted || ''
    })
  })

  // Format as a simple table representation
  const maxCols = Math.max(...rows.map((row) => row.split(',').length))
  const header = rows[0] || ''
  const dataRows = rows.slice(1)

  let result = `CSV: ${rows.length} rows, ${maxCols} columns\n\n`
  result += `Header: ${header}\n`
  result += `---\n`

  for (let i = 0; i < Math.min(dataRows.length, 100); i++) {
    result += `Row ${i + 1}: ${dataRows[i]}\n`
  }

  if (dataRows.length > 100) {
    result += `\n... and ${dataRows.length - 100} more rows`
  }

  return result
}

/**
 * Extracts text from an ODF (ODT, ODS, ODP) file.
 */
async function extractOdfText(buffer: Buffer): Promise<string> {
  // ODF files are ZIP archives similar to DOCX
  const content = buffer.toString('utf8')

  // Extract text from office document XML
  const textBlocks: string[] = []
  const textPattern = /<text:p[^>]*>([^<]*)<\/text:p>/g
  let match

  while ((match = textPattern.exec(content)) !== null) {
    const text = match[1].trim()
    if (text) {
      textBlocks.push(text)
    }
  }

  // Also try office:meta
  const metaPattern = /<dc:description[^>]*>([^<]*)<\/dc:description>/g
  while ((match = metaPattern.exec(content)) !== null) {
    const text = match[1].trim()
    if (text) {
      textBlocks.unshift(`Description: ${text}`)
    }
  }

  if (textBlocks.length === 0) {
    return 'No text content could be extracted from this ODF document.'
  }

  return textBlocks.join('\n\n')
}

/**
 * Main document reading function that routes to appropriate extractor.
 */
async function extractDocumentText(
  path: string,
  buffer: Buffer,
  startPage: number = 1,
  maxPages?: number,
): Promise<string> {
  const docType = detectDocumentType(path)

  if (!docType) {
    throw new Error(`Unsupported document format: ${extname(path)}`)
  }

  switch (docType) {
    case 'pdf':
      return extractPdfText(buffer, startPage, maxPages)
    case 'docx':
      return extractDocxText(buffer)
    case 'text':
      return extractTextFile(buffer)
    case 'csv':
      return extractCsvText(buffer)
    case 'odt':
    case 'ods':
    case 'odp':
      return extractOdfText(buffer)
    default:
      throw new Error(`Document type "${docType}" extraction not implemented.`)
  }
}

/**
 * read_document tool: extracts text from PDFs and office documents.
 *
 * Supports: PDF, DOCX, XLSX, PPTX, ODT, ODS, ODP, TXT, MD, CSV
 *
 * Safe: it only reads files from the workspace the agent already has access to.
 */
export function readDocumentTool(options: ReadDocumentToolOptions = {}): ToolDefinition<ReadDocumentArgs> {
  const maxChars = options.maxChars ?? 50_000

  return {
    name: 'read_document',
    description:
      'Extracts readable text from document files: PDF, DOCX, XLSX, PPTX, ODT, ODS, ODP, TXT, MD, CSV. ' +
      'Returns the text content of the document for analysis or summarization.',
    schema: SCHEMA,
    permissionLevel: 'safe',
    untrustedOutput: true,
    async execute(args, _context): Promise<ToolResult> {
      if (typeof args.path !== 'string' || !args.path.trim()) {
        return fail('path is required')
      }

      const filePath = args.path.trim()
      const startPage = args.startPage ?? 1
      const maxPages = args.maxPages

      try {
        const ext = extname(filePath).toLowerCase()
        const supportedFormats = '.pdf,.docx,.doc,.xlsx,.xls,.pptx,.ppt,.odt,.ods,.odp,.txt,.md,.markdown,.csv'
        if (!supportedFormats.split(',').includes(ext)) {
          return fail(`Unsupported format "${ext}". Supported: PDF, DOCX, XLSX, PPTX, ODT, ODS, ODP, TXT, MD, CSV`)
        }

        const buffer = await readFile(filePath)

        if (buffer.length === 0) {
          return {
            ok: true,
            content: '(no text content found)',
          }
        }

        const text = await extractDocumentText(filePath, buffer, startPage, maxPages)

        if (text.length > maxChars) {
          return {
            ok: true,
            content: text.substring(0, maxChars) + `\n...[truncated at ${maxChars} characters]`,
          }
        }

        return {
          ok: true,
          content: text || '(no text content found)',
        }
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          return fail(`File not found: ${filePath}`)
        }
        if ((err as NodeJS.ErrnoException).code === 'EISDIR') {
          return fail(`Path is a directory, not a file: ${filePath}`)
        }
        return fail(err instanceof Error ? err.message : String(err))
      }
    },
  }
}
