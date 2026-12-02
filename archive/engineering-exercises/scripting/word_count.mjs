const args = JSON.parse(process.env.IMPEX_ARGS || '{}');
const text = typeof args.text === 'string' ? args.text : '';
// Split on whitespace (space, tab, newline) and filter empty strings
const words = text.trim().split(/\s+/).filter(Boolean);
const count = text.trim() === '' ? 0 : words.length;
console.log(count);