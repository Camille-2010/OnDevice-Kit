import axios from 'axios';
import {
  fetchGGUFSpecs,
  fetchModelFilesDetails,
  fetchModels,
  verifyHfToken,
} from '../hf';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

beforeEach(() => {
  jest.clearAllMocks();
});

describe('fetchModels', () => {
  it('should fetch models with basic parameters', async () => {
    const mockResponse = {
      data: [{id: 'model1'}],
      headers: {
        link: '<https://huggingface.co/api/models?cursor=next-page-link>',
      },
    };
    mockedAxios.get.mockResolvedValueOnce(mockResponse);

    const result = await fetchModels({search: 'test'});

    expect(mockedAxios.get).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        params: expect.objectContaining({search: 'test'}),
      }),
    );
    expect(result).toEqual({
      models: [{id: 'model1'}],
      nextLink: 'https://huggingface.co/api/models?cursor=next-page-link',
    });
  });

  it('should handle missing pagination link', async () => {
    const mockResponse = {
      data: [{id: 'model1'}],
      headers: {},
    };
    mockedAxios.get.mockResolvedValueOnce(mockResponse);

    const result = await fetchModels({});
    expect(result.nextLink).toBeNull();
  });

  it('镜像分页地址不带 Authorization', async () => {
    mockedAxios.get.mockResolvedValueOnce({data: [], headers: {}});

    await fetchModels({
      nextPageUrl: 'https://hf-mirror.com/api/models?cursor=next',
      authToken: 'secret',
    });

    const [, config] = mockedAxios.get.mock.calls[0];
    expect(config?.headers).not.toHaveProperty('Authorization');
  });

  it('官方失败后的镜像重试不带 Authorization', async () => {
    mockedAxios.get.mockRejectedValueOnce(new Error('network'));
    mockedAxios.get.mockResolvedValueOnce({data: [], headers: {}});

    await fetchModels({authToken: 'secret'});

    const [, config] = mockedAxios.get.mock.calls[1];
    expect(config?.headers).not.toHaveProperty('Authorization');
  });

  it('忽略非 Hugging Face 的分页地址', async () => {
    mockedAxios.get.mockResolvedValueOnce({
      data: [],
      headers: {link: '<https://example.com/steal>'},
    });

    const result = await fetchModels({authToken: 'secret'});
    expect(result.nextLink).toBeNull();
  });
});

describe('verifyHfToken', () => {
  it('镜像探活不发送令牌', async () => {
    global.fetch = jest
      .fn()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({status: 401});

    await verifyHfToken('secret');

    const [, mirrorInit] = (global.fetch as jest.Mock).mock.calls[1];
    expect(mirrorInit.headers).not.toHaveProperty('Authorization');
  });
});

describe('API error handling', () => {
  it('should handle network errors in fetchModels', async () => {
    const error = new Error('Network error');
    // 现在会先打官方源、失败后打镜像重试；两次都失败才抛错。
    mockedAxios.get.mockRejectedValue(error);

    await expect(fetchModels({})).rejects.toThrow('Network error');
  });

  it('should handle non-ok responses in fetchModelFilesDetails', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce({
      ok: false,
      statusText: 'Not Found',
    });

    await expect(fetchModelFilesDetails('model1')).rejects.toThrow(
      'Error fetching model files: Not Found',
    );
  });
});

describe('fetchGGUFSpecs', () => {
  it('should parse GGUF specs correctly', async () => {
    const mockSpecs = {
      gguf: {
        params: 7,
        type: 'f16',
      },
    };
    global.fetch = jest.fn().mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve(mockSpecs),
    });

    const result = await fetchGGUFSpecs('model1');
    expect(result).toEqual(mockSpecs);
  });
});
