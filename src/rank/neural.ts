import { join } from "node:path";

export interface Neural {
  embed(texts: string[]): Promise<number[][]>;
  crossScore(query: string, texts: string[]): Promise<number[]>;
}

const EMBED_MODEL = "Xenova/all-MiniLM-L6-v2";
const CROSS_MODEL = "Xenova/ms-marco-MiniLM-L-6-v2";
const PKG = "@huggingface/transformers";

let loading: Promise<Neural | null> | undefined;
let lastError: string | undefined;

/** True when the optional model runtime is installed. Does not download models. */
export async function neuralInstalled(): Promise<boolean> {
  try {
    await import(/* @vite-ignore */ PKG as string);
    return true;
  } catch {
    return false;
  }
}

export function neuralError(): string | undefined {
  return lastError;
}

/**
 * Loads small quantized models on first use (tens of MB each, stored under
 * ~/.seekpack/models). Returns null when @huggingface/transformers is not
 * installed or the models can't be downloaded, and ranking stays lexical.
 */
export function loadNeural(home: string): Promise<Neural | null> {
  if (loading) return loading;
  loading = (async () => {
    let tf: any;
    try {
      tf = await import(/* @vite-ignore */ PKG as string);
    } catch {
      lastError = `${PKG} is not installed`;
      return null;
    }
    try {
      tf.env.cacheDir = join(home, "models");
      tf.env.allowLocalModels = true;
      const embedder = await tf.pipeline("feature-extraction", EMBED_MODEL, { dtype: "q8" });
      const tokenizer = await tf.AutoTokenizer.from_pretrained(CROSS_MODEL);
      const cross = await tf.AutoModelForSequenceClassification.from_pretrained(CROSS_MODEL, { dtype: "q8" });
      return {
        async embed(texts: string[]) {
          const out = await embedder(texts, { pooling: "mean", normalize: true });
          return out.tolist() as number[][];
        },
        async crossScore(query: string, texts: string[]) {
          if (!texts.length) return [];
          const inputs = tokenizer(new Array(texts.length).fill(query), { text_pair: texts, padding: true, truncation: true, max_length: 512 });
          const { logits } = await cross(inputs);
          return (logits.tolist() as number[][]).map((r) => 1 / (1 + Math.exp(-r[0]!)));
        },
      } satisfies Neural;
    } catch (e) {
      lastError = `Could not load ranking models: ${(e as Error).message}`;
      return null;
    }
  })();
  return loading;
}

export function cosine(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
}
