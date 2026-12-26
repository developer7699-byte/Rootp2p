import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { MAX_OBJECT_BYTES, ObjectStore } from './object-store';

jest.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: jest.fn(),
}));

const mockGetSignedUrl = jest.mocked(getSignedUrl);

const CONFIG = {
  endpoint: 'http://localhost:9000',
  bucket: 'fundfusion-evidence',
  accessKeyId: 'minioadmin',
  secretAccessKey: 'minioadmin',
};

/**
 * The S3 client itself is stubbed — this is wiring against a known API
 * shape, not the ledger, so there is nothing here PostgreSQL's row locking
 * would need to prove. `send` is returned alongside the client (rather than
 * read back off it later) so assertions never reference a bound method off
 * an object literal.
 */
function fakeClient() {
  const send = jest.fn().mockResolvedValue({});
  const client = { send } as unknown as S3Client;
  return { client, send };
}

describe('ObjectStore', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('puts an object then signs a URL for the same bucket and key', async () => {
    const { client, send } = fakeClient();
    // Deliberately a URL that does NOT contain the key: the only thing that
    // should convince this test the key round-tripped is the GetObjectCommand
    // actually passed to getSignedUrl, never the mocked return value — a
    // tautological assertion against the stub would still pass if signedUrl
    // silently built the wrong command.
    mockGetSignedUrl.mockResolvedValue('https://example.test/unrelated-url');
    const store = new ObjectStore(CONFIG, client);
    const body = Buffer.from('fake-png-bytes');

    await store.put('evidence/abc.png', body, 'image/png');

    expect(send).toHaveBeenCalledWith(expect.any(PutObjectCommand));
    const putCommand = (send.mock.calls[0] as [PutObjectCommand])[0];
    expect(putCommand.input).toEqual({
      Bucket: 'fundfusion-evidence',
      Key: 'evidence/abc.png',
      Body: body,
      ContentType: 'image/png',
    });

    await store.signedUrl('evidence/abc.png', 300);

    expect(mockGetSignedUrl).toHaveBeenCalledWith(
      client,
      expect.any(GetObjectCommand),
      { expiresIn: 300 },
    );
    const getCommand = (
      mockGetSignedUrl.mock.calls[0] as [S3Client, GetObjectCommand, unknown]
    )[1];
    expect(getCommand.input).toEqual({
      Bucket: 'fundfusion-evidence',
      Key: 'evidence/abc.png',
    });
  });

  it('rejects a content type outside image/png, image/jpeg, image/webp', async () => {
    const { client, send } = fakeClient();
    const store = new ObjectStore(CONFIG, client);

    await expect(
      store.put('evidence/abc.pdf', Buffer.from('x'), 'application/pdf'),
    ).rejects.toThrow(/content type/i);
    expect(send).not.toHaveBeenCalled();
  });

  it('rejects a body over 5 MB', async () => {
    const { client, send } = fakeClient();
    const store = new ObjectStore(CONFIG, client);
    const tooBig = Buffer.alloc(MAX_OBJECT_BYTES + 1);

    await expect(
      store.put('evidence/abc.png', tooBig, 'image/png'),
    ).rejects.toThrow(/5 ?MB|exceeds/i);
    expect(send).not.toHaveBeenCalled();
  });

  it('fails closed at construction when credentials are missing', () => {
    const { client } = fakeClient();
    expect(
      () => new ObjectStore({ ...CONFIG, accessKeyId: '' }, client),
    ).toThrow(/S3_ACCESS_KEY|accessKeyId/);
  });
});
