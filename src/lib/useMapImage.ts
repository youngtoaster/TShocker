import { useEffect, useState } from 'react';
import { getStudioAuthToken } from './api';

export function useMapImage(url: string) {
  const [image, setImage] = useState({ url: '', src: '', error: '' });
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    let src = '';
    const token = getStudioAuthToken();
    fetch(url, {
      signal: controller.signal,
      headers: token ? { Authorization: 'Bearer ' + token } : {},
    }).then(async response => {
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || 'Map unavailable');
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      src = URL.createObjectURL(blob);
      setImage({ url, src, error: '' });
    }).catch(error => {
      if (!controller.signal.aborted) setImage({ url, src: '', error: error.message });
    });
    return () => {
      controller.abort();
      if (src) URL.revokeObjectURL(src);
    };
  }, [url]);
  return image.url === url ? image : { src: '', error: '' };
}
