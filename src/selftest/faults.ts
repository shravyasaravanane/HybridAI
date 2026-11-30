/**
 * Self-test instrumentation around the engine's model factory.
 *
 *  - Records every model call (mode, exact prompt, cloud system instruction,
 *    where it actually ran) so the suite can inspect the real cloud payload.
 *  - Optionally injects failures that real Chrome cannot produce on demand.
 *
 * The routing policy, fallback chain and Privacy Shield are NOT modified:
 * the real HybridEngine runs unchanged on top of this factory.
 */
import { InferenceMode, type HybridParams } from 'firebase/ai';
import type { ModelFactory, ModelLike } from '../ai/engine';
import { ENTITY_SCHEMA } from '../ai/privacy';

export type Fault =
  /** Gemini Nano not downloaded: on-device calls throw; PREFER_ON_DEVICE goes to the cloud like the SDK would. */
  | 'nano-missing'
  /** Gemini Nano starts answering, then crashes mid-request (task calls only, not the Privacy Shield scan). */
  | 'nano-mid-stream'
  /** Every cloud call is rejected by App Check (403). */
  | 'cloud-app-check'
  /** Every cloud call fails with a network error. */
  | 'cloud-network';

export interface CapturedCall {
  kind: 'task' | 'entity-scan';
  /** Mode the engine asked for. */
  requestedMode: InferenceMode;
  /** Mode actually used (differs only under 'nano-missing'). */
  sentMode: InferenceMode;
  prompt: string;
  systemInstruction?: string;
  /** Where the model really ran, from the SDK's inferenceSource. */
  source?: 'on_device' | 'in_cloud';
  /** Error message if the call failed. */
  failed?: string;
}

/** True when this call may have sent its prompt to the cloud. */
export function mayHaveReachedCloud(c: CapturedCall): boolean {
  if (c.sentMode === InferenceMode.ONLY_ON_DEVICE) return false;
  if (c.sentMode === InferenceMode.ONLY_IN_CLOUD) return true;
  return c.source === 'in_cloud' || c.failed !== undefined; // PREFER_ON_DEVICE: depends on what the SDK did
}

export function simulatedCloudError(kind: 'cloud-app-check' | 'cloud-network'): Error {
  return kind === 'cloud-app-check'
    ? Object.assign(new Error('[403] PERMISSION_DENIED: Firebase App Check token is invalid (simulated)'), { code: 'permission-denied' })
    : new TypeError('Failed to fetch (simulated network failure)');
}

export function instrument(base: ModelFactory, faults: Fault[], calls: CapturedCall[]): ModelFactory {
  const has = (f: Fault) => faults.includes(f);
  const cloudFault = faults.find((f): f is 'cloud-app-check' | 'cloud-network' => f === 'cloud-app-check' || f === 'cloud-network');

  return (params: HybridParams): ModelLike => {
    const kind: CapturedCall['kind'] = params.onDeviceParams?.promptOptions?.responseConstraint === ENTITY_SCHEMA ? 'entity-scan' : 'task';
    // Without Nano, the SDK's PREFER_ON_DEVICE mode can only use the cloud.
    const sentMode = has('nano-missing') && params.mode === InferenceMode.PREFER_ON_DEVICE ? InferenceMode.ONLY_IN_CLOUD : params.mode;
    const model = base({ ...params, mode: sentMode });
    const systemInstruction = typeof params.inCloudParams?.systemInstruction === 'string' ? params.inCloudParams.systemInstruction : undefined;

    const begin = (prompt: unknown): CapturedCall => {
      const call: CapturedCall = { kind, requestedMode: params.mode, sentMode, prompt: String(prompt), systemInstruction };
      calls.push(call);
      return call;
    };
    /** Throws if a fault applies before the model is called. */
    const preflight = (call: CapturedCall) => {
      let err: Error | undefined;
      // (Mid-request Nano crashes are injected after the call starts; see crashNano below.)
      if (sentMode === InferenceMode.ONLY_ON_DEVICE && has('nano-missing')) {
        err = new Error('Local LanguageModel API not available in this environment (simulated: Gemini Nano not downloaded)');
      } else if (sentMode !== InferenceMode.ONLY_ON_DEVICE && cloudFault) {
        err = simulatedCloudError(cloudFault);
      }
      if (err) {
        call.failed = err.message;
        throw err;
      }
    };
    const crashNano = kind === 'task' && sentMode === InferenceMode.ONLY_ON_DEVICE && has('nano-mid-stream');

    const generateContent = (async (request: unknown) => {
      const call = begin(request);
      preflight(call);
      try {
        const res = await model.generateContent(request as string);
        call.source = res.response.inferenceSource as CapturedCall['source'];
        if (crashNano) throw new Error('Gemini Nano session crashed mid-request (simulated)');
        return res;
      } catch (err) {
        call.failed = (err as Error).message;
        throw err;
      }
    }) as ModelLike['generateContent'];

    const generateContentStream = (async (request: unknown) => {
      const call = begin(request);
      preflight(call);
      let res;
      try {
        res = await model.generateContentStream(request as string);
      } catch (err) {
        call.failed = (err as Error).message;
        throw err;
      }
      const inner = res;
      inner.response.then((r) => { call.source = (r.inferenceSource as CapturedCall['source']) ?? call.source; }).catch(() => {});
      async function* stream() {
        for await (const chunk of inner.stream) {
          if (chunk.inferenceSource) call.source = chunk.inferenceSource as CapturedCall['source'];
          yield chunk;
          if (crashNano) {
            call.failed = 'Gemini Nano session crashed mid-answer (simulated)';
            throw new Error(call.failed);
          }
        }
      }
      return { stream: stream(), response: inner.response };
    }) as unknown as ModelLike['generateContentStream'];

    return {
      initializeDeviceModel: (cb) => model.initializeDeviceModel(cb),
      generateContent,
      generateContentStream,
    };
  };
}
