import { forwardRef, useEffect, useImperativeHandle, useRef, type ComponentType, type Ref } from 'react';
import { Platform, View } from 'react-native';
import { WebView } from 'react-native-webview';
import * as Crypto from 'expo-crypto';
import { useExpensePdfChannel, type ExpensePdfHandle } from '../lib/use-expense-pdf-channel';

const NativePdfView = WebView as unknown as ComponentType<{
  ref?: Ref<WebView>;
  originWhitelist?: string[];
  source?: { html: string; baseUrl?: string };
  onMessage?: (event: { nativeEvent: { data: string } }) => void;
  javaScriptEnabled?: boolean;
  domStorageEnabled?: boolean;
  nestedScrollEnabled?: boolean;
  setSupportMultipleWindows?: boolean;
  allowsInlineMediaPlayback?: boolean;
  style?: object;
  androidLayerType?: 'none' | 'software' | 'hardware';
}>;

export type { ExpensePdfHandle };

export const ExpensePdfEditor = forwardRef<ExpensePdfHandle, {
  bytes: Uint8Array;
  height: number;
  weekStart?: string;
  weekEnd?: string;
  onError?: (message: string) => void;
  onItems?: (items: string[], occupied?: boolean[]) => void;
}>(function ExpensePdfEditor({ bytes, height, weekStart, weekEnd, onError, onItems }, ref) {
  const webRef = useRef<WebView>(null);
  const channel = useExpensePdfChannel(
    bytes,
    () => Crypto.randomUUID(),
    onError,
    onItems,
    weekStart && weekEnd ? { weekStart, weekEnd } : null,
  );
  useImperativeHandle(ref, () => ({ readFields: channel.readFields }), [channel.readFields]);
  useEffect(() => {
    channel.postRef.current = (message) => {
      webRef.current?.injectJavaScript(`window.onHostMessage(${JSON.stringify(message)}); true;`);
    };
  }, [channel.postRef]);
  return (
    <View style={{ height, borderWidth: 1, borderColor: '#d8dde3', borderRadius: 8, overflow: 'hidden', backgroundColor: '#e6e8eb' }}>
      <NativePdfView
        ref={webRef}
        originWhitelist={['*']}
        source={{ html: channel.html, baseUrl: 'https://cdn.jsdelivr.net' }}
        onMessage={(event) => channel.onMessage(event.nativeEvent.data)}
        javaScriptEnabled
        domStorageEnabled
        nestedScrollEnabled
        setSupportMultipleWindows={false}
        allowsInlineMediaPlayback
        style={{ flex: 1, backgroundColor: '#e6e8eb' }}
        androidLayerType={Platform.OS === 'android' ? 'hardware' : undefined}
      />
    </View>
  );
});
