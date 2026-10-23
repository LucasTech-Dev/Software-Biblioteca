import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { destinoPerfilLogin } from '../script/loginAccess.js';
import { identificarPerfilEmail, preverPerfilEmail } from '../script/registrationProfile.js';

async function abrirLogin(config = {}) {
  const chamadas = [];
  const elementos = new Map();
  const elemento = id => {
    if (!elementos.has(id)) elementos.set(id, {
      value: '', disabled: false, textContent: '', style: {},
      classList: { toggle() {} }, setAttribute() {}, addEventListener() {},
      insertAdjacentElement() {}, focus() {}, remove() {}
    });
    return elementos.get(id);
  };
  elemento('inp-id').value = 'pessoa@educar.rs.gov.br';
  elemento('inp-senha').value = ' senha com espaços ';
  const window = { location: { href: '' }, showAppMessage: mensagem => chamadas.push(['mensagem', mensagem]) };
  const context = vm.createContext({ window, console, document: { getElementById: elemento, createElement: () => elemento('erro') } });
  const auth = {};
  const imports = {
    signInWithEmailAndPassword: async (_auth, email, senha) => {
      chamadas.push(['auth', email, senha]);
      if (config.authError) throw { code: config.authError };
      return { user: { uid: 'uid-autenticado', emailVerified: config.verificado !== false } };
    },
    signOut: async () => chamadas.push(['signOut']),
    auth, db: {}, doc: (_db, colecao, uid) => ({ colecao, uid }),
    getDocFromServer: async ref => {
      chamadas.push(['servidor', ref.colecao, ref.uid]);
      if (config.readError) throw { code: config.readError };
      return { exists: () => !config.ausente, data: () => config.perfil ?? { perfil: 'aluno', ativo: true, bloqueado: false } };
    }, destinoPerfilLogin, identificarPerfilEmail, preverPerfilEmail
  };
  const module = new vm.SourceTextModule(await readFile(new URL('../script/login.js', import.meta.url), 'utf8'), { context });
  await module.link(async () => new vm.SyntheticModule(Object.keys(imports), function () {
    for (const [name, value] of Object.entries(imports)) this.setExport(name, value);
  }, { context }));
  await module.evaluate();
  return { window, chamadas, elemento };
}

test('login consulta o UID autenticado no servidor e usa o perfil salvo', async () => {
  const login = await abrirLogin();
  await login.window.handleLogin();
  assert.deepEqual(login.chamadas[0], ['auth', 'pessoa@educar.rs.gov.br', ' senha com espaços ']);
  assert.deepEqual(login.chamadas[1], ['servidor', 'usuarios', 'uid-autenticado']);
  assert.equal(login.window.location.href, 'indexTelaAluno.html');
});

test('professor ativo vai para seu painel', async () => {
  const login = await abrirLogin({ perfil: { perfil: 'professor', ativo: true, bloqueado: false } });
  await login.window.handleLogin();
  assert.equal(login.window.location.href, 'telaProfessor.html');
});

for (const config of [
  { perfil: { perfil: 'aluno', bloqueado: true } },
  { perfil: { perfil: 'professor', bloqueado: true } },
  { perfil: { perfil: 'professor', ativo: false } },
  { perfil: { perfil: 'desconhecido' } },
  { ausente: true },
  { readError: 'permission-denied' },
  { readError: 'unavailable' }
]) {
  test(`login recusa e encerra sessão: ${JSON.stringify(config)}`, async () => {
    const login = await abrirLogin(config);
    await login.window.handleLogin();
    assert.equal(login.window.location.href, '');
    assert.ok(login.chamadas.some(([acao]) => acao === 'signOut'));
    assert.ok(login.chamadas.some(([acao]) => acao === 'mensagem'));
    assert.equal(login.elemento('btn-entrar').disabled, false);
  });
}

test('credenciais inválidas não consultam o banco', async () => {
  const login = await abrirLogin({ authError: 'auth/invalid-credential' });
  await login.window.handleLogin();
  assert.equal(login.window.location.href, '');
  assert.equal(login.chamadas.some(([acao]) => acao === 'servidor'), false);
  assert.equal(login.elemento('btn-entrar').disabled, false);
  assert.equal(login.elemento('msg-feedback').textContent, 'E-mail ou senha incorretos.');
});


test('login não verificado encaminha para espera e mantém sessão para confirmar e reenviar', async () => {
  const login = await abrirLogin({ verificado: false });
  await login.window.handleLogin();
  assert.equal(login.window.location.href, 'verificarEmail.html');
  assert.equal(login.chamadas.some(([acao]) => acao === 'signOut'), false);
});
