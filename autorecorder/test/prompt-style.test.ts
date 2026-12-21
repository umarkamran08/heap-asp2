/** How prompts are simplified before they are typed. Pure, so it can be tested without a browser. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accepted } from '../core/attach-file';
import { pagePrompts, simplePrompt, typedPrompt } from '../core/prompt-style';

const CASES: [string, string][] = [
  ['Find me a flight from SFO to JFK on United for $289.', 'find me a flight from sfo to jfk on united for $289'],
  ['Hi! In one sentence, what can you do?', 'hi in one sentence what can you do'],
  ['Add a task called "Write the launch post".', 'add a task called write the launch post'],
  ["What's the weather in Paris? Then find flights.", "what's the weather in paris then find flights"],
  ["Remember 'teal' and that I don\u2019t eat dairy.", "remember teal and that i don't eat dairy"],
  ['Draw three boxes: Idea, Build,Ship \u2014 then stop\u2026', 'draw three boxes idea build ship then stop'],
  ['Use the requestApproval tool. Pass productId tr-1.', 'use the requestApproval tool pass productId tr-1'],
  ['Ask with approve_governed_action (verdict require_approval).', 'ask with approve_governed_action verdict require_approval'],
  ['Email Alex@Example.com, then open https://React.dev/Learn.', 'email Alex@Example.com then open https://React.dev/Learn'],
  ['Show $1,200.50 at 09:00 in Next.js, 20% off.', 'show $1200.50 at 09:00 in next.js 20% off'],
  ['Give me a one-line tip: 3 + 4 & 5', 'give me a one-line tip 3 + 4 & 5'],
];

for (const [from, to] of CASES) {
  test(`simplePrompt: ${from}`, () => {
    assert.equal(simplePrompt(from), to);
    assert.equal(simplePrompt(to), to, 'a second pass changes nothing');
  });
}

test('pagePrompts simplifies both fields and leaves exactPrompt pages alone', () => {
  assert.deepEqual(pagePrompts({ prompt: 'Say hi!', prompts: ['Say hi!', 'Roll a D20.'] }), { prompt: 'say hi', prompts: ['say hi', 'roll a d20'] });
  assert.deepEqual(pagePrompts({ prompt: 'Keep THIS, please.', exactPrompt: true }), { prompt: 'Keep THIS, please.' });
  assert.equal(typedPrompt('Keep THIS, please.'), 'Keep THIS, please.', 'sendPrompt keeps it too');
  assert.equal(typedPrompt('Another ONE.'), 'another one');
});

test('accepted: which files the Open window lists', () => {
  assert.ok(accepted('sample.png', 'image/*'));
  assert.ok(!accepted('sample.pdf', 'image/*'));
  assert.ok(accepted('sample.pdf', '.pdf,image/png'));
  assert.ok(accepted('README.md', '*/*') && accepted('README.md', ''));
});
