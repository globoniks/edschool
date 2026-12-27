import { isNativeApp } from '../lib/platform';

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * Hand a generated file to the user: a normal download in the browser, the
 * share sheet (save to Files/Drive, WhatsApp, print...) in the apps, whose web
 * view ignores download links.
 */
export async function saveFile(blob: Blob, fileName: string): Promise<void> {
  if (isNativeApp) {
    const [{ Filesystem, Directory }, { Share }] = await Promise.all([
      import('@capacitor/filesystem'),
      import('@capacitor/share'),
    ]);
    const { uri } = await Filesystem.writeFile({
      path: fileName.replace(/[\\/:*?"<>|]/g, '_'),
      data: await toBase64(blob),
      directory: Directory.Cache,
    });
    try {
      await Share.share({ title: fileName, files: [uri] });
    } catch (error) {
      // Closing the share sheet rejects too; that is a choice, not a failure.
      if (!/cancel/i.test((error as Error)?.message ?? '')) throw error;
    }
    return;
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
