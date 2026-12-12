export type ModelFileRole = 'model' | 'shortlist' | 'vocab' | 'srcvocab' | 'trgvocab';

export interface ManifestFileEntry {
  name: string;
  role: ModelFileRole;
  compressedSha256: string;
  compressedBytes: number;
  location: string;
}

export interface ManifestPairEntry {
  pair: string;
  source: string;
  target: string;
  tier: string;
  totalCompressedBytes: number;
  files: ManifestFileEntry[];
}

export interface TranslationModelManifest {
  schemaVersion: number;
  commitSha: string;
  baseUrl: string;
  pairs: ManifestPairEntry[];
}

export type TranslationPairPlan =
  | { kind: 'direct'; entry: ManifestPairEntry }
  | { kind: 'pivot'; first: ManifestPairEntry; second: ManifestPairEntry };

export interface InstalledModelInfo {
  pair: string;
  source: string;
  target: string;
  tier: string;
  commitSha: string;
  totalCompressedBytes: number;
  installedAt: number;
}

export type TranslationStatus =
  | 'IDLE'
  | 'IDENTIFYING_LANGUAGE'
  | 'NEEDS_SOURCE_LANGUAGE'
  | 'NEEDS_MODEL_DOWNLOAD'
  | 'DOWNLOADING_MODEL'
  | 'TRANSLATING'
  | 'DONE'
  | 'ERROR'
  | 'SAME_LANGUAGE';

export interface TranslationState {
  status: TranslationStatus;
  translatedText: string;
  sourceLanguage: string;
  targetLanguage: string;
  sourceCode: string;
  targetCode: string;
  requiredPairs: string[];
  downloadSizeBytes: number;
  downloadProgress: number; // 0..1
  errorMessage: string;
  showingOriginal: boolean;
}

export const INITIAL_TRANSLATION_STATE: TranslationState = {
  status: 'IDLE',
  translatedText: '',
  sourceLanguage: '',
  targetLanguage: '',
  sourceCode: '',
  targetCode: '',
  requiredPairs: [],
  downloadSizeBytes: 0,
  downloadProgress: 0,
  errorMessage: '',
  showingOriginal: false,
};

export interface DecompressedPairBuffers {
  pair: string;
  modelName: string;
  modelBuf: ArrayBuffer;
  shortlistBuf: ArrayBuffer;
  srcVocabBuf: ArrayBuffer;
  trgVocabBuf: ArrayBuffer | null;
}

export type WorkerRequest =
  | {
      id: string;
      type: 'translate';
      pair: string;
      chunks: string[];
      buffers?: DecompressedPairBuffers;
    }
  | {
      id: string;
      type: 'hasPair';
      pair: string;
    }
  | {
      id: string;
      type: 'cancel';
      targetId: string;
    }
  | {
      id: string;
      type: 'evict';
      pair?: string;
    };

export type WorkerResponse =
  | { id: string; ok: true; translations?: string[]; loaded?: boolean }
  | { id: string; ok: false; error: string; cancelled?: boolean };

export interface BrowserSupportResult {
  supported: boolean;
  reason: string | null;
}

export interface StorageSummary {
  installedBytes: number;
  quotaBytes: number | null;
  usageBytes: number | null;
}
