import {
  BERT_EXPECTED_BYTES,
  ROLE_MODEL_FILES,
  ROLE_PACK_FILES,
  SHARED_BERT_FILE,
  SHARED_VOCAB_FILE,
  BUNDLED_ROLE_CATALOG,
  isRoleReady,
  isValidRoleId,
  roleModelsDirPath,
  rolePackDirPath,
  roleStatusLabel,
  sharedModelsDirPath,
  type RoleModelStatus,
} from '../roleLayout';

describe('roleLayout', () => {
  const root = '/data/user/0/app/files/gsv';

  it('builds layout paths under the gsv root', () => {
    expect(rolePackDirPath(root, 'arona')).toBe(`${root}/roles/arona/pack`);
    expect(roleModelsDirPath(root, 'arona')).toBe(`${root}/roles/arona/models`);
    expect(sharedModelsDirPath(root)).toBe(`${root}/models`);
  });

  it('validates role ids used as folder/URL segments', () => {
    expect(isValidRoleId('arona')).toBe(true);
    expect(isValidRoleId('Arona_cn-2')).toBe(true);
    expect(isValidRoleId('../etc')).toBe(false);
    expect(isValidRoleId('白子')).toBe(false);
    expect(isValidRoleId('')).toBe(false);
    expect(isValidRoleId('a'.repeat(49))).toBe(false);
  });

  it('derives role status labels from pack + model presence', () => {
    const base: RoleModelStatus = {
      roleId: 'arona',
      source: 'bundled',
      hasPack: true,
      packFiles: [...ROLE_PACK_FILES],
      modelFiles: [],
      modelBytes: 0,
    };
    expect(isRoleReady(base)).toBe(false);
    expect(roleStatusLabel(base)).toBe('角色包就绪 · 待导入权重');

    const full: RoleModelStatus = {
      ...base,
      modelFiles: [...ROLE_MODEL_FILES],
      modelBytes: 100,
    };
    expect(isRoleReady(full)).toBe(true);
    expect(roleStatusLabel(full)).toBe('可用');

    const noPack: RoleModelStatus = {
      ...full,
      hasPack: false,
      packFiles: [],
    };
    expect(isRoleReady(noPack)).toBe(false);
    expect(roleStatusLabel(noPack)).toBe('权重就绪 · 缺角色包');

    const partial: RoleModelStatus = {
      ...base,
      modelFiles: ['gpt_encoder.onnx'],
    };
    expect(roleStatusLabel(partial)).toBe('权重不完整（1/3）');
  });

  it('ships a catalog entry for the bundled role', () => {
    expect(BUNDLED_ROLE_CATALOG[0].roleId).toBe('arona');
    expect(Object.keys(BUNDLED_ROLE_CATALOG[0].modelBytes)).toHaveLength(
      ROLE_MODEL_FILES.length,
    );
    expect(BERT_EXPECTED_BYTES).toBeGreaterThan(500_000_000);
    expect(SHARED_BERT_FILE).toBe('bert.onnx');
    expect(SHARED_VOCAB_FILE).toBe('bert-vocab.txt');
  });
});
