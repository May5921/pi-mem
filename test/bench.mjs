import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { snapshot, save, LIMIT } from '../index.ts';
const d=mkdtempSync(join(tmpdir(),'grow-bench-'));
try {
  const file=join(d,'MEMORY.md');
  save(file,snapshot(file).revision,'# Memory\n- '+ 'a'.repeat(LIMIT-13));
  const times=[];
  for(let i=0;i<105;i++){const start=performance.now();snapshot(file);if(i>=5)times.push(performance.now()-start);}
  times.sort((a,b)=>a-b);
  console.log('100 bounded Markdown reads; p50',times[49].toFixed(3),'ms; p95',times[94].toFixed(3),'ms');
} finally {rmSync(d,{recursive:true,force:true});}
