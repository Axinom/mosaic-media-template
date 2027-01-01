import {
  MosaicError,
  mosaicErrorMappingFactory,
} from '@axinom/mosaic-service-common';
import { GraphQLClient } from 'graphql-request';
import { capitalize } from 'inflection';
import { CuePoint, VideoStream } from 'media-messages';
import urljoin from 'url-join';
import { CommonErrors } from '../../../common';
import { videoCuePointTypes } from '../../../domains/register-video-cue-point-types';
import {
  getSdk,
  GetVideosQuery,
  VideoEncoder,
} from '../../../generated/graphql/video';
import { SnapshotValidationResult } from '../../../publishing';
import { PublishVideo, TrailerJSONSelectable } from '../models';
import { buildManifestUrl, VideoCdnConfig } from './build-manifest-url';
import { isSupportedPublishFormat } from './supported-video-formats';

const formatList = (formats: Iterable<string>): string =>
  [...formats].map((f) => `'${f}'`).join(', ');

export type GqlVideo = NonNullable<GetVideosQuery['videos']>['nodes'][0];

interface VideoApiResults {
  validation: SnapshotValidationResult[];
  result: PublishVideo[];
}

const getMappedError = mosaicErrorMappingFactory(
  (error: Error & { code?: string; response?: { errors?: unknown[] } }) => {
    if (error?.code === 'ECONNREFUSED') {
      return {
        ...CommonErrors.ServiceNotAccessible,
        messageParams: ['Video'],
      };
    }

    if (error.response?.errors) {
      return {
        ...CommonErrors.PublishVideosMetadataRequestError,
        details: {
          errors: error.response?.errors,
        },
      };
    }

    return CommonErrors.PublishVideosMetadataRequestError;
  },
);

const getManifestUrl = (
  gqlVideo: GqlVideo,
  manifestType: 'DASH' | 'HLS',
  typeText: string,
  cdnConfig: VideoCdnConfig,
  validation: SnapshotValidationResult[],
): string | null => {
  const [absoluteUrl, relativePath] =
    manifestType === 'DASH'
      ? [gqlVideo.dashManifestPath, gqlVideo.dashManifestRelativePath]
      : [gqlVideo.hlsManifestPath, gqlVideo.hlsManifestRelativePath];
  const { url, issue } = buildManifestUrl(absoluteUrl, relativePath, cdnConfig);

  if (issue === 'NO_RELATIVE_PATH') {
    validation.push({
      context: 'VIDEO',
      message: `${typeText} video with id '${gqlVideo.id}' has a ${manifestType} manifest that is not an absolute URL. It is published unchanged instead of using the CDN.`,
      severity: 'WARNING',
    });
  }
  // Custom videos can be hosted anywhere, so this is only unexpected for
  // encoded videos.
  if (
    issue === 'OUTSIDE_ORIGIN' &&
    gqlVideo.videoEncoder !== VideoEncoder.Custom
  ) {
    validation.push({
      context: 'VIDEO',
      message: `${typeText} video with id '${gqlVideo.id}' has the ${manifestType} manifest '${url?.replace(/[?#].*$/, '')}', which is not under VIDEO_CDN_ORIGIN_URL '${cdnConfig.videoCdnOriginUrl}'. The storage URL is published instead of the CDN URL.`,
      severity: 'WARNING',
    });
  }

  return url;
};

const processVideo = (
  videoId: string,
  gqlVideos: GqlVideo[],
  assignmentType: Exclude<PublishVideo['type'], undefined>,
  alternativeType: Exclude<PublishVideo['type'], undefined>,
  cdnConfig: VideoCdnConfig,
  validation: SnapshotValidationResult[],
  result: PublishVideo[],
): void => {
  const typeText = capitalize(assignmentType);
  const gqlVideo = gqlVideos.find((i) => i.id === videoId);
  if (!gqlVideo) {
    validation.push({
      context: 'VIDEO',
      message: `${typeText} video with id '${videoId}' no longer exists.`,
      severity: 'WARNING',
    });
    return;
  }

  // The Video Service may return output formats that the publish message
  // schema does not allow. Such a video cannot be published.
  const outputFormat: string = gqlVideo.outputFormat;
  if (!isSupportedPublishFormat(outputFormat)) {
    validation.push({
      context: 'VIDEO',
      message: `${typeText} video with id '${videoId}' has the unsupported output format '${outputFormat}' and is not published.`,
      severity: 'WARNING',
    });
    return;
  }

  const tags = gqlVideo.videosTags.nodes.map((tag) => tag.name);
  const videoStreams: VideoStream[] = [];
  const unsupportedStreamFormats = new Set<string>();
  for (const s of gqlVideo.videoStreams.nodes) {
    const format: string = s.format;
    if (!isSupportedPublishFormat(format)) {
      unsupportedStreamFormats.add(format);
      continue;
    }
    videoStreams.push({
      key_id: s.keyId,
      iv: s.iv,
      format,
      file: s.file,
      label: s.label,
      language_code: s.languageCode,
      bitrate_in_kbps: s.bitrateInKbps,
      type: s.type,
      file_template: s.fileTemplate,
      codecs: s.codecs,
      frame_rate: s.frameRate,
      height: s.height,
      width: s.width,
      display_aspect_ratio: s.displayAspectRatio,
      pixel_aspect_ratio: s.pixelAspectRatio,
      sampling_rate: s.samplingRate,
      language_name: s.languageName,
    });
  }
  if (unsupportedStreamFormats.size > 0) {
    validation.push({
      context: 'VIDEO',
      message: `${typeText} video with id '${videoId}' has streams with unsupported format(s) ${formatList(unsupportedStreamFormats)}. These streams are not published.`,
      severity: 'WARNING',
    });
  }

  const cuePoints: CuePoint[] = gqlVideo.cuePoints.nodes.map((cp) => {
    return {
      cue_point_type_key: cp.cuePointTypeKey,
      time_in_seconds: cp.timeInSeconds,
      value: cp.value,
    };
  });

  if (
    tags.length > 0 &&
    tags.findIndex(
      (tag) => tag.toLowerCase() === alternativeType.toLowerCase(),
    ) > -1
  ) {
    validation.push({
      context: 'VIDEO',
      message: `Possible video type mismatch! Video with type tag '${alternativeType}' is assigned as ${typeText} video.`,
      severity: 'WARNING',
    });
  }

  if (gqlVideo.encodingState !== 'READY') {
    validation.push({
      context: 'VIDEO',
      message: `${typeText} video has not finished encoding.`,
      severity: 'ERROR',
    });
  }

  if (assignmentType === 'MAIN' && gqlVideo.previewStatus !== 'APPROVED') {
    validation.push({
      context: 'VIDEO',
      message: `${typeText} video was not approved by Quality Assurance.`,
      severity: 'ERROR',
    });
  }

  if (assignmentType === 'TRAILER' && gqlVideo.previewStatus !== 'APPROVED') {
    validation.push({
      context: 'VIDEO',
      message: `${typeText} video was not approved by Quality Assurance.`,
      severity: 'WARNING',
    });
  }

  result.push({
    type: assignmentType,
    title: gqlVideo.title,
    is_protected: gqlVideo.isProtected,
    output_format: outputFormat,
    length_in_seconds: gqlVideo.lengthInSeconds,
    hls_manifest: getManifestUrl(
      gqlVideo,
      'HLS',
      typeText,
      cdnConfig,
      validation,
    ),
    dash_manifest: getManifestUrl(
      gqlVideo,
      'DASH',
      typeText,
      cdnConfig,
      validation,
    ),
    audio_languages: gqlVideo.audioLanguages.filter(Boolean) as string[],
    subtitle_languages: gqlVideo.subtitleLanguages.filter(Boolean) as string[],
    caption_languages: gqlVideo.captionLanguages.filter(Boolean) as string[],
    video_streams: videoStreams,
    cue_points: cuePoints,
  });
};

export const getVideosMetadata = async (
  videoServiceBaseUrl: string,
  authToken: string,
  mainVideoId: string | null,
  trailers: TrailerJSONSelectable[],
  cdnConfig: VideoCdnConfig,
): Promise<VideoApiResults> => {
  const videoIds = trailers.map((t) => t.video_id);
  if (mainVideoId) {
    videoIds.push(mainVideoId);
  }

  if (videoIds.length === 0) {
    return { result: [], validation: [] };
  }

  try {
    const client = new GraphQLClient(urljoin(videoServiceBaseUrl, 'graphql'));
    const { GetVideos } = getSdk(client);
    const { data } = await GetVideos(
      {
        filter: { id: { in: videoIds } },
        cuePointFilter: {
          cuePointTypeKey: { in: videoCuePointTypes.map((t) => t.key) },
        },
      },
      { Authorization: `Bearer ${authToken}` },
    );

    if (!data.videos?.nodes) {
      throw new MosaicError({
        ...CommonErrors.PublishVideosMetadataRequestError,
        logInfo: {
          reason:
            'The request to the Video Service succeeded, but no videos were returned and an explicit error was not thrown.',
        },
      });
    }

    const validation: SnapshotValidationResult[] = [];
    const publishData: PublishVideo[] = [];

    if (mainVideoId) {
      processVideo(
        mainVideoId,
        data.videos.nodes,
        'MAIN',
        'TRAILER',
        cdnConfig,
        validation,
        publishData,
      );
    }

    for (const trailerAssignment of trailers) {
      processVideo(
        trailerAssignment.video_id,
        data.videos.nodes,
        'TRAILER',
        'MAIN',
        cdnConfig,
        validation,
        publishData,
      );
    }

    return { result: publishData, validation };
  } catch (error) {
    // Throwing an actual error instead of returning a validation error because
    // this usually gets called in context of a message handler and there is a
    // chance to recover using the message retry strategy.
    throw getMappedError(error);
  }
};
