import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));

// 자식 프로세스의 파일 읽기만 가로챈다. 실제 tool/·SKILL.md의 이름이나 내용은 건드리지 않는다.
function runBlocked(mode, body) {
  const source = `
    import assert from 'node:assert/strict';
    import { createRequire, syncBuiltinESMExports } from 'node:module';
    import { fileURLToPath } from 'node:url';
    import { resolve, normalize } from 'node:path';
    const require = createRequire(import.meta.url);
    const fs = require('node:fs'), fsp = require('node:fs/promises');
    const originals = new Set(['SKILL.md', 'tool/ttj-kakao-core.ps1', 'tool/ttj-kakao.cmd']
      .map(p => normalize(resolve(p)).toLowerCase()));
    let originalReads = 0;
    const isOriginal = p => {
      const value = p instanceof URL ? fileURLToPath(p) : typeof p === 'string' ? p : null;
      return value && originals.has(normalize(resolve(value)).toLowerCase());
    };
    const intercept = (object, name) => {
      const original = object[name];
      object[name] = function(path, ...rest) {
        if (isOriginal(path)) {
          originalReads++;
          if (${JSON.stringify(mode)} === 'changed') return Buffer.from('changed reference');
          throw Object.assign(new Error('ORIGINAL_FILE_BLOCKED'), { code: 'ENOENT' });
        }
        return original.call(this, path, ...rest);
      };
    };
    intercept(fsp, 'readFile');
    intercept(fs, 'readFileSync');
    syncBuiltinESMExports();
    ${body}
    assert.equal(originalReads, 0, 'Production code read an original reference file');
  `;
  return spawnSync(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "-e", source],
    {
      cwd: root,
      encoding: "utf8",
      windowsHide: true,
      timeout: 15000,
      env: {
        ...process.env,
        TZ: "UTC",
        // CLI 도움말 오류 경로는 DB를 조회하지 않는다. 실제 연결 정보도 테스트 자식에 전달하지 않는다.
        DATABASE_URL: "postgresql://test:test@127.0.0.1:9/runtime_independence",
      },
    },
  );
}

for (const mode of ["missing", "changed"]) {
  test(`TypeScript adapter works with ${mode} original reference files`, () => {
    const result = runBlocked(
      mode,
      `
      const { skill } = await import('./scripts/briefing/skill.ts');
      const personalPc = await import('./scripts/pc-agent.mjs');
      assert.equal(typeof personalPc.runAgent, 'function');
      assert.equal(typeof personalPc.checkedTask, 'function');
      if (process.platform === 'win32') {
        const help = await skill('help');
        assert.equal(help.engine, 'node-native');
        assert.equal(help.capabilities.length, 12);
      } else {
        await assert.rejects(skill('help'), /requires Windows/);
      }
      assert.equal(new Date().getTimezoneOffset(), 0);
      await assert.rejects(skill('read', 'synthetic-room'), /한국 시간/);
    `,
    );
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
  });
}

test("briefing CLI startup reaches command handling without the original files", () => {
  const result = runBlocked(
    "missing",
    `
    process.argv = [process.execPath, resolve('scripts/briefing/main.ts'), '__usage_probe__'];
    await import('./scripts/briefing/main.ts');
  `,
  );
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /명령: register, generate/);
  assert.doesNotMatch(result.stderr, /ORIGINAL_FILE_BLOCKED|원본 스킬과 일치/);
});
