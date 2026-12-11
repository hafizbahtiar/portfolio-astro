// AI chat write cards: a waiting card's text is markdown (the invoice draft card lists its items as a table), so it is
// rendered by ChatMarkdown (DOM nodes only, never innerHTML); a saved result stays plain text.
import { expect } from 'bun:test'
const src = await Bun.file(new URL('../src/components/admin/ai-chat/ToolCallCard.tsx', import.meta.url)).text()
expect(src).toContain('import { ChatMarkdown } from "./ChatMarkdown"')
expect(src).toContain('const body = open ? call.card : call.result')
expect(src).toContain('{open ? <ChatMarkdown text={body} /> : call.result}')
expect(src).toContain(': call.result}')
console.log('AI chat card renders markdown tables: OK')
