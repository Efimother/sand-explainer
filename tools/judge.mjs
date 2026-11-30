// Модель-судья для замеров (не в показе): оценивает сценарии из data/bench-<метка>.json по правилам обучения новичков.
// Запуск: node tools/judge.mjs <метка> [модель=haiku]. Тратит лимиты подписки: по одному короткому запросу на ответ.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const tag = process.argv[2], model = process.argv[3] || 'haiku';
if (!tag) { console.log('node tools/judge.mjs <метка> [модель]'); process.exit(1); }
const file = path.join(import.meta.dirname, '..', 'data', `bench-${tag}.json`);
const runs = JSON.parse(fs.readFileSync(file, 'utf8'));
const bin = [process.env.CLAUDE_BIN, process.env.APPDATA && path.join(process.env.APPDATA, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'), path.join(os.homedir(), '.local', 'bin', 'claude.exe')]
  .find(p => p && fs.existsSync(p)) || (() => { try { return execFileSync(process.platform === 'win32' ? 'where' : 'which', ['claude'], { encoding: 'utf8' }).split(/\r?\n/).find(p => /\.exe$/i.test(p) || process.platform !== 'win32'); } catch { return 'claude'; } })();

const CRIT = {
  plain: 'понятно новичку или ребёнку 10–12 лет: бытовые слова, нет терминов без объяснения, нет английских слов и аббревиатур',
  answer_first: 'первый слайд сразу отвечает на вопрос простыми словами и говорит, зачем это зрителю (не определение)',
  one_idea: 'на каждом слайде одна новая мысль; на весь ответ не больше 3–4 новых понятий',
  example_first: 'сначала знакомый пример или аналогия из жизни, потом общее правило',
  mechanism: 'есть механизм: каждый шаг отвечает на «почему?» к предыдущему',
  misconception: 'если у темы есть частое заблуждение — оно названо и прямо опровергнуто (если заблуждения нет — 2)',
  picture: 'на каждом слайде картинка (элементы и see) показывает то, о чём фраза; нет украшений и текста, повторяющего фразу',
  takeaway: 'в конце вывод: что делать или помнить',
};
const ask = prompt => new Promise(resolve => {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(CLAUDE_CODE_|CLAUDECODE$|CLAUDE_AGENT_SDK_|ANTHROPIC_|CLAUDE_PID$)/.test(k)) delete env[k];
  const p = spawn(bin, ['-p', '--model', model, '--tools', '', '--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands'], { env, cwd: os.tmpdir(), windowsHide: true });
  let out = '';
  p.stdout.on('data', d => { out += d; });
  p.on('close', () => resolve(out));
  p.stdin.end(prompt);
});

const totals = Object.fromEntries(Object.keys(CRIT).map(k => [k, 0]));
for (const r of runs) {
  const slides = r.script.map((b, i) => `${i + 1}. «${b.say}» | на экране: ${(b.add || []).map(e => [e.t, e.label || e.title || e.text || '', e.see ? 'рисунок: ' + e.see : '', e.q ? 'силуэт ' + e.q : ''].filter(Boolean).join(' ')).join('; ') || '(прежний слайд)'}`).join('\n');
  const text = await ask(`Оцени короткое видеообъяснение (голос + слайды) для зрителя-новичка по критериям, каждый 0, 1 или 2.\nВопрос зрителя: ${r.q}\nСлайды:\n${slides}\n\nКритерии:\n${Object.entries(CRIT).map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nОтветь только JSON: {"plain":n,"answer_first":n,"one_idea":n,"example_first":n,"mechanism":n,"misconception":n,"picture":n,"takeaway":n,"worst":"одна фраза — главный недостаток"}`);
  const m = /\{[\s\S]*\}/.exec(text);
  let j = null; try { j = m && JSON.parse(m[0]); } catch {}
  if (!j) { console.log(`${r.q}: судья не ответил JSON`); continue; }
  const sum = Object.keys(CRIT).reduce((s, k) => s + (+j[k] || 0), 0);
  for (const k of Object.keys(CRIT)) totals[k] += +j[k] || 0;
  console.log(`${r.q}: ${sum}/16 — ${j.worst || ''}`);
}
const n = runs.length;
console.log(`\nИТОГО «${tag}» (${model}): ${(Object.values(totals).reduce((a, b) => a + b, 0) / n).toFixed(1)}/16 в среднем`);
console.log(Object.entries(totals).map(([k, v]) => `${k} ${(v / n).toFixed(1)}`).join(' · '));
