import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { snapshot, save, recall, LIMIT, RECALL_LIMIT } from '../index.ts';
const d=mkdtempSync(join(tmpdir(),'grow-bench-'));
try {
  const file=join(d,'MEMORY.md');
  const text='# Memory\n'+Array.from({length:1000},(_,i)=>'- project '+i+' unrelated configuration example data').join('\n')+'\n- Use pnpm for package management';
  save(file,snapshot(file).revision,text);
  const times=[];
  let result;
  for(let i=0;i<105;i++){const start=performance.now();result=recall(snapshot(file).text,'pnpm package management');if(i>=5)times.push(performance.now()-start);}
  times.sort((a,b)=>a-b);
  if (!result.text.includes('Use pnpm') || result.text.length>RECALL_LIMIT || text.length>LIMIT) throw Error('recall regression');
  console.log('100 reads + recalls from',text.length,'characters;',result.text.length,'injected; p50',times[49].toFixed(3),'ms; p95',times[94].toFixed(3),'ms');
} finally {rmSync(d,{recursive:true,force:true});}
