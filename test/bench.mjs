import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { read, add, change, recall } from '../memory.ts';
import assert from 'node:assert/strict';
const d = mkdtempSync(join(tmpdir(), 'grow-bench-'));
try {
  change(d, (a) => {
    for (let i = 0; i < 999; i++)
      add(a, '第 ' + i + ' 条项目经验，构建时检查依赖版本并先运行单元测试。').state = 'active';
    add(a, '底部导航使用 Material 3 原生选中指示器').state = 'active';
  });
  const times = [];
  for (let i = 0; i < 105; i++) {
    const start = performance.now();
    const out = recall(read(d), '帮我修改底栏');
    const elapsed = performance.now() - start;
    assert.match(out, /Material 3/);
    if (i >= 5) times.push(elapsed);
  }
  times.sort((a, b) => a - b);
  console.log(
    '1000 entries, 100 local reads + recalls, warm FS, Node',
    process.version,
    'p50',
    times[49].toFixed(2),
    'ms p95',
    times[94].toFixed(2),
    'ms',
  );
} finally {
  rmSync(d, { recursive: true, force: true });
}
