import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readDocumentTool } from './read-document.js'
import type { ToolExecutionContext } from '@open-agent/agent'

const ctx: ToolExecutionContext = {
  taskId: 'test-task',
  signal: new AbortController().signal,
}

describe('tools-documents', () => {
  let tempDir: string

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'documents-test-'))
  })

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true })
  })

  it('fails for unsupported file format', async () => {
    const tool = readDocumentTool()
    const result = await tool.execute({ path: join(tempDir, 'unknown.xyz') }, ctx)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('Unsupported format')
  })

  it('fails for non-existent file', async () => {
    const tool = readDocumentTool()
    const result = await tool.execute({ path: join(tempDir, 'nonexistent.txt') }, ctx)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('File not found')
  })

  it('reads a plain text file', async () => {
    const filePath = join(tempDir, 'test.txt')
    await writeFile(filePath, 'Hello, world!\nThis is a test file.')

    const tool = readDocumentTool()
    const result = await tool.execute({ path: filePath }, ctx)
    expect(result.ok).toBe(true)
    expect(result.content).toContain('Hello, world!')
    expect(result.content).toContain('This is a test file.')
  })

  it('reads a markdown file', async () => {
    const filePath = join(tempDir, 'test.md')
    await writeFile(filePath, '# Header\n\nSome **bold** text and *italic* text.')

    const tool = readDocumentTool()
    const result = await tool.execute({ path: filePath }, ctx)
    expect(result.ok).toBe(true)
    expect(result.content).toContain('# Header')
    expect(result.content).toContain('bold')
  })

  it('applies maxChars limit', async () => {
    const filePath = join(tempDir, 'large.txt')
    const largeText = 'A'.repeat(10000)
    await writeFile(filePath, largeText)

    const tool = readDocumentTool({ maxChars: 1000 })
    const result = await tool.execute({ path: filePath }, ctx)
    expect(result.ok).toBe(true)
    // Check that truncation happened - content should be ~1000 + message (~30 chars)
    expect(result.content.length).toBeGreaterThan(1000)
    expect(result.content.length).toBeLessThan(1050)
    expect(result.content).toContain('[truncated')
  })

  it('handles empty file', async () => {
    const filePath = join(tempDir, 'empty.txt')
    await writeFile(filePath, '')

    const tool = readDocumentTool()
    const result = await tool.execute({ path: filePath }, ctx)
    expect(result.ok).toBe(true)
    expect(result.content).toBe('(no text content found)')
  })

  it('validates path is required', async () => {
    const tool = readDocumentTool()
    // @ts-expect-error - testing invalid args
    const result = await tool.execute({}, ctx)
    expect(result.ok).toBe(false)
    expect(result.error).toBe('path is required')
  })
})
