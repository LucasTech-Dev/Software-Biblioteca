import { test } from 'node:test';
import assert from 'node:assert/strict';
import { destinoPerfilLogin } from '../script/loginAccess.js';

test('destino é definido pelo perfil salvo, sem depender do e-mail digitado', () => {
  assert.equal(destinoPerfilLogin({ perfil: 'professor', email: 'outro@estudante', ativo: true, bloqueado: false }, true), 'telaProfessor.html');
  assert.equal(destinoPerfilLogin({ perfil: 'aluno', email: 'outro@educar', ativo: true, bloqueado: false }, true), 'indexTelaAluno.html');
});

for (const perfil of ['aluno', 'professor']) {
  for (const status of [{ ativo: false }, { bloqueado: true }, { ativo: false, bloqueado: true }]) {
    test(`recusa ${perfil} com status ${JSON.stringify(status)}`, () => {
      assert.throws(() => destinoPerfilLogin({ perfil, ...status }), { code: 'access/blocked' });
    });
  }
}

test('recusa cadastro ausente e perfil desconhecido', () => {
  assert.throws(() => destinoPerfilLogin(null), { code: 'access/missing-profile' });
  assert.throws(() => destinoPerfilLogin({ perfil: 'admin' }), { code: 'access/invalid-profile' });
});

test('preserva compatibilidade com contas antigas sem flags de status', () => {
  assert.equal(destinoPerfilLogin({ perfil: 'aluno' }, true), 'indexTelaAluno.html');
});


test('perfis não verificados ficam aguardando confirmação', () => {
  for (const perfil of ['aluno', 'professor']) {
    assert.equal(destinoPerfilLogin({ perfil }, false), 'verificarEmail.html');
    assert.equal(destinoPerfilLogin({ perfil }), 'verificarEmail.html');
  }
});
