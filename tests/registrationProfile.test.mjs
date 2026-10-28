import { test } from 'node:test';
import assert from 'node:assert/strict';
import { identificarPerfilEmail, preverPerfilEmail, extrairMatriculaEmail } from '../script/registrationProfile.js';

test('identifica perfil de professor pelo domínio educar sem diferenciar maiúsculas', () => {
  assert.equal(identificarPerfilEmail('Pessoa@educar.rs.gov.br'), 'professor');
  assert.equal(identificarPerfilEmail('Pessoa@EDUCAR'), 'professor');
  assert.equal(identificarPerfilEmail('Pessoa@campus.educar.rs.gov.br'), '');
});

test('identifica perfil de aluno pelo domínio estudante sem diferenciar maiúsculas', () => {
  assert.equal(identificarPerfilEmail('aluno@estudante.rs.gov.br'), 'aluno');
  assert.equal(identificarPerfilEmail('aluno@ESTUDANTE'), 'aluno');
  assert.equal(identificarPerfilEmail('aluno@campus.estudante.rs.gov.br'), '');
});

test('não atribui perfil para e-mail ausente, malformado ou com outro domínio', () => {
  assert.equal(identificarPerfilEmail(''), '');
  assert.equal(identificarPerfilEmail('nome@outro.edu.br'), '');
  assert.equal(identificarPerfilEmail('nome@educar.exemplo.com'), '');
  assert.equal(identificarPerfilEmail('nome@estudante.exemplo.com'), '');
  assert.equal(identificarPerfilEmail('nome@@educar'), '');
});

test('mantém o perfil durante cada etapa da digitação do domínio', () => {
  for (const [base, perfil] of [['educar', 'professor'], ['estudante', 'aluno']]) {
    const dominio = `${base}.rs.gov.br`;
    for (let tamanho = base.length; tamanho <= dominio.length; tamanho++) {
      assert.equal(preverPerfilEmail(`nome@${dominio.slice(0, tamanho)}`), perfil);
    }
    assert.equal(preverPerfilEmail(`nome@${base}.exemplo.com`), '');
    assert.equal(identificarPerfilEmail(`nome@${base}.rs.gov.`), '');
  }
});

test('extrai números após o último traço do e-mail do aluno preservando zeros', () => {
  assert.equal(extrairMatriculaEmail('fulano-5454554@estudante.rs.gov.br'), '5454554');
  assert.equal(extrairMatriculaEmail('nome-composto-005454@ESTUDANTE.RS.GOV.BR'), '005454');
  assert.equal(extrairMatriculaEmail('  aluno-123@estudante.rs.gov.br  '), '123');
});
test('não extrai matrícula de professor, domínio estranho ou sufixo não numérico', () => {
  for (const email of ['', 'fulano@estudante.rs.gov.br', 'fulano-123abc@estudante.rs.gov.br',
    'fulano-123@educar.rs.gov.br', 'fulano-123@estudante.rs.gov.br.exemplo.com']) {
    assert.equal(extrairMatriculaEmail(email), '');
  }
});
