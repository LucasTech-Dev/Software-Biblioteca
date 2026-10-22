import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

// Executa o trecho real de inicialização do guard, sem simular seu seletor de rotas.
const source = await readFile(new URL('../script/pageGuard.js', import.meta.url), 'utf8');
const inicio = source.indexOf('// Todas as páginas operacionais');
assert.ok(inicio >= 0);
const guard = source.slice(inicio);

async function abrir(pathname) {
  let holds = 0;
  let imports = 0;
  const redirects = [];
  const context = vm.createContext({
    console: { error() {} },
    window: {
      location: { pathname, replace: destino => redirects.push(destino) },
      PageGuard: { hold: () => holds++ }
    }
  });
  const script = new vm.Script(guard, {
    importModuleDynamically: async () => { imports++; throw new Error('Falha simulada no carregamento'); }
  });
  script.runInContext(context);
  await new Promise(resolve => setImmediate(resolve));
  return { holds, imports, redirects };
}

for (const nome of ['login', 'cadastro', 'verificarEmail']) {
  for (const sufixo of ['', '.html', '/', '.html/']) {
    const path = `/pages/${nome}${sufixo}`;
    test(`${path} é público e não inicia ciclo de redirecionamento`, async () => {
      assert.deepEqual(await abrir(path), { holds: 0, imports: 0, redirects: [] });
    });
  }
}

for (const nome of ['acervo', 'telaProfessor', 'indexTelaAluno', 'emprestimos', 'addLivros', 'administracao']) {
  for (const sufixo of ['', '.html']) {
    test(`/pages/${nome}${sufixo} mantém proteção e falha fechada`, async () => {
      assert.deepEqual(await abrir(`/pages/${nome}${sufixo}`), {
        holds: 1, imports: 1, redirects: ['login.html']
      });
    });
  }
}
