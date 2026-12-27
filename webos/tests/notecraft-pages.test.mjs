import test from 'node:test';
import assert from 'node:assert/strict';
import {selectNotePages} from '../app.mjs';

const pages=['NoteCraft/Project/Plans/Shared/index.md','NoteCraft/Project/Plans/Other/index.html'];
function host(answer) {return {ui:{prompt:async (message,options)=>{
  assert.match(message,/Only these pages will be shared/);
  assert.equal(options.title,'Share NoteCraft pages');
  return answer;
}}};}

test('only explicitly numbered pages are selected', async()=>{
  assert.deepEqual(await selectNotePages(host('2, 1'),pages,new AbortController().signal),[pages[1],pages[0]]);
  assert.equal(await selectNotePages(host(null),pages,new AbortController().signal),null);
});

test('invalid and duplicate selections fail', async()=>{
  for (const input of ['', '0', '3', '1,1', '-1', '1;2', '1.5']) {
    await assert.rejects(selectNotePages(host(input),pages,new AbortController().signal));
  }
  await assert.rejects(selectNotePages(host('1'),[],new AbortController().signal));
  const many=Array.from({length:13},(_,i)=>`NoteCraft/N/S/P${i}/index.md`);
  await assert.rejects(selectNotePages(host(Array.from({length:13},(_,i)=>i+1).join(',')),many,new AbortController().signal));
});
