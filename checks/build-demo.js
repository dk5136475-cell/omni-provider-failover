import { readFile, writeFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const [page, source, license] = await Promise.all([
  read('../examples/playground.html'), read('../index.js'), read('../LICENSE')
]);
const entry = "import { createFailover, ProviderHttpError } from '../index.js';";
if (!page.includes(entry) || /<\/script/i.test(source)) throw new Error('Unexpected demo inputs');
const output = page.replace(entry, () => '/*\n' + license + '*/\n' + source);
await writeFile('playground.html', output);
console.log('Open playground.html in your browser. Everything runs locally.');
