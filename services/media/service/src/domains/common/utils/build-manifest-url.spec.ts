import { buildManifestUrl } from './build-manifest-url';

describe('buildManifestUrl', () => {
  const videoCdnBaseUrl = 'https://cdn.example.com';
  const s3 = 'https://my-bucket.s3.eu-west-1.amazonaws.com';
  const azure = 'https://acc.blob.core.windows.net';

  it.each([
    ['S3', s3, '/abc/m.mpd', undefined, '/abc/m.mpd'],
    ['S3, origin without path', s3, '/abc/m.mpd', s3, '/abc/m.mpd'],
    ['S3, origin path', s3, '/videos/abc/m.mpd', `${s3}/videos`, '/abc/m.mpd'],
    ['trailing slash', s3, '/videos/abc/m.mpd', `${s3}/videos/`, '/abc/m.mpd'],
    ['Azure', azure, '/out/abc/m.mpd', undefined, '/out/abc/m.mpd'],
    ['Azure, container', azure, '/out/abc/m.mpd', `${azure}/out`, '/abc/m.mpd'],
    ['raw path is kept', s3, '/a%20b/../m.mpd', s3, '/a%20b/../m.mpd'],
    [
      'host in different case',
      'https://ACC.blob.core.windows.net',
      '/out/m.mpd',
      azure,
      '/out/m.mpd',
    ],
  ])(
    '%s -> CDN URL',
    (_name, host, relativePath, videoCdnOriginUrl, expectedPath) => {
      // Act
      const result = buildManifestUrl(`${host}${relativePath}`, relativePath, {
        videoCdnBaseUrl,
        videoCdnOriginUrl,
      });

      // Assert
      expect(result).toEqual({ url: `${videoCdnBaseUrl}${expectedPath}` });
    },
  );

  it.each([
    ['https://cdn.example.com/', 'https://cdn.example.com/abc/m.mpd'],
    ['https://cdn.example.com/vod', 'https://cdn.example.com/vod/abc/m.mpd'],
    ['https://cdn.example.com/vod/', 'https://cdn.example.com/vod/abc/m.mpd'],
  ])('CDN base URL %s -> %s', (baseUrl, expected) => {
    // Act
    const result = buildManifestUrl(`${s3}/abc/m.mpd?sig=1`, '/abc/m.mpd', {
      videoCdnBaseUrl: baseUrl,
    });

    // Assert
    expect(result).toEqual({ url: expected });
  });

  it.each([
    ['other host', 'https://partner.example.com', '/videos/m.mpd'],
    ['global S3 host', 'https://my-bucket.s3.amazonaws.com', '/videos/m.mpd'],
    ['other folder', s3, '/archive/m.mpd'],
    ['folder with the same prefix', s3, '/videos2/m.mpd'],
    ['folder in different case', s3, '/Videos/m.mpd'],
  ])('%s -> unchanged, outside of origin', (_name, host, relativePath) => {
    // Act
    const result = buildManifestUrl(`${host}${relativePath}`, relativePath, {
      videoCdnBaseUrl,
      videoCdnOriginUrl: `${s3}/videos`,
    });

    // Assert
    expect(result).toEqual({
      url: `${host}${relativePath}`,
      issue: 'OUTSIDE_ORIGIN',
    });
  });

  it('CDN not configured -> unchanged', () => {
    // Act
    const result = buildManifestUrl(`${s3}/m.mpd?sig=1`, '/m.mpd', {});

    // Assert
    expect(result).toEqual({ url: `${s3}/m.mpd?sig=1` });
  });

  it('No manifest -> null without issue', () => {
    // Act
    const result = buildManifestUrl(null, null, { videoCdnBaseUrl });

    // Assert
    expect(result).toEqual({ url: null });
  });

  it('No relative path -> unchanged, not mappable', () => {
    // Act
    const result = buildManifestUrl('some/m.mpd', null, { videoCdnBaseUrl });

    // Assert
    expect(result).toEqual({ url: 'some/m.mpd', issue: 'NO_RELATIVE_PATH' });
  });
});
