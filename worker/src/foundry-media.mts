import type { PublicMediaItem } from '../../src/osdk/media-references.mts';
import { mediaItemResponse as render } from '../../src/osdk/media-read.mts';
import { audioMetadata, isAudioType } from './foundry-media-audio.mts';
import { EML_MEDIA_TYPE, emlMetadata } from './foundry-media-email.mts';
import { spreadsheetFormat, spreadsheetMetadata } from './foundry-media-spreadsheet.mts';

export {
  FOUNDRY_MEDIA_SETS, MEDIA_SET_READ_SCOPE, MEDIA_PROPERTY_ROUTE, MEDIA_ITEM_ROUTE,
  mediaPathSegments, readMediaProperty, requireMediaItem, type MediaRecords,
} from '../../src/osdk/media-read.mts';

export function mediaItemResponse(item: PublicMediaItem, representation: string | undefined, request: Request) {
  return render(item, representation, request, async item => {
    const sheetFormat = spreadsheetFormat(item.mediaType);
    return item.mediaType.toLowerCase() === EML_MEDIA_TYPE
      ? await emlMetadata(item.bytes).catch(() => undefined)
      : sheetFormat ? await spreadsheetMetadata(item.bytes, sheetFormat).catch(() => undefined)
      : isAudioType(item.mediaType) ? await audioMetadata(item.bytes, item.mediaType) : undefined;
  });
}
