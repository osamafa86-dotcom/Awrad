import { Platform } from 'react-native';

import { ar } from '../messages/ar';

/** QA-20 (web): the document title names the screen, «اليوم — أوراد»; the static export starts at «أوراد». */
export function setDocumentTitle(screen: string | null): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  document.title = screen ? ar.app.documentTitle(screen) : ar.app.name;
}
