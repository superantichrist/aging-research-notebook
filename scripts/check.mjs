import { readFile } from 'node:fs/promises';
import { validate } from './schema.mjs';
const data = JSON.parse(await readFile(new URL('../data/research.json', import.meta.url), 'utf8'));
const errors = validate(data);
if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
else console.log(`데이터 확인 완료: 노트 ${data.cards.length}개, 리포트 ${data.reports.length}개, 진행 기록 ${data.updates.length}개`);
