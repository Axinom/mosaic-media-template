import { rejectionOf } from '@axinom/mosaic-service-common';
import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { CommonErrors } from '../../../common';
import { createTestConfig } from '../../../tests/test-utils';
import {
  getLocalizationsMetadata,
  LOCALIZATION_REQUEST_TIMEOUT_MS,
} from './get-localizations-metadata';

describe('getLocalizationsMetadata request timeout', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    // Accepts requests but never responds, simulating a hanging Localization Service.
    server = createServer(() => undefined);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('Localization Service does not respond -> request is aborted with a timeout error', async () => {
    // Arrange
    // Shortens the real timeout, so the test does not wait for it.
    const timeoutMs = 300;
    const createTimeoutSignal = AbortSignal.timeout.bind(AbortSignal);
    const timeoutSpy = vi
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation(() => createTimeoutSignal(timeoutMs));
    const config = createTestConfig({
      LOCALIZATION_SERVICE_BASE_URL: baseUrl,
    });

    // Act
    const error = await rejectionOf(
      getLocalizationsMetadata(config, 'token', '1', 'movie_genre'),
    );

    // Assert
    expect(timeoutSpy).toHaveBeenCalledWith(LOCALIZATION_REQUEST_TIMEOUT_MS);
    expect(error).toMatchObject({
      message: 'The request to the Localization service timed out.',
      code: CommonErrors.ServiceRequestTimeout.code,
    });
  });
});
