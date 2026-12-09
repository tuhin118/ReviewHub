import { apiRequest } from './apiClient.ts';
import type { AdminBootstrapData } from '../types/api.ts';

export interface AdminBootstrapFormInput {
  name: string;
  email: string;
  password: string;
  confirmPassword: string;
  bootstrapSecret: string;
}

export interface ValidatedAdminBootstrapPayload {
  name: string;
  email: string;
  password: string;
  bootstrapSecret: string;
}

export interface BootstrapErrorInfo {
  status: number;
  code: string;
  kind: 'network' | 'config' | 'forbidden' | 'validation' | 'server';
  message: string;
  alreadyBootstrapped: boolean;
  reenterSensitiveHint: boolean;
}

export type BootstrapRequestFn = <T>(
  path: string,
  init?: RequestInit,
) => Promise<{ data: T; requestId: string }>;

export function validateAdminBootstrapInput(
  input: AdminBootstrapFormInput,
): { ok: true; payload: ValidatedAdminBootstrapPayload } | { ok: false; message: string } {
  const name = input.name.trim();
  if (name.length < 2 || name.length > 80) {
    return { ok: false, message: 'Admin name must be between 2 and 80 characters.' };
  }

  const email = input.email.trim().toLowerCase();
  if (email.length < 5 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, message: 'Please enter a valid admin email address.' };
  }

  if (input.password.length < 8 || input.password.length > 128) {
    return { ok: false, message: 'Password must be between 8 and 128 characters.' };
  }

  if (input.password !== input.confirmPassword) {
    return { ok: false, message: 'Password and Confirm Password do not match.' };
  }

  // Preserve exact bootstrapSecret characters without trimming or normalizing
  if (input.bootstrapSecret.length < 24) {
    return {
      ok: false,
      message: 'Bootstrap secret must be at least 24 characters long.',
    };
  }

  return {
    ok: true,
    payload: {
      name,
      email,
      password: input.password,
      bootstrapSecret: input.bootstrapSecret,
    },
  };
}

export function classifyBootstrapError(error: unknown): BootstrapErrorInfo {
  if (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    'code' in error &&
    'message' in error
  ) {
    const err = error as { status: number; code: string; message: string };

    if (err.status === 0 || err.code === 'NETWORK_ERROR') {
      return {
        status: 0,
        code: 'NETWORK_ERROR',
        kind: 'network',
        message: 'Network error: Unable to reach ReviewHub API. Check your internet connection.',
        alreadyBootstrapped: false,
        reenterSensitiveHint: true,
      };
    }

    if (err.status === 503) {
      return {
        status: 503,
        code: err.code,
        kind: 'config',
        message: err.message || 'Admin bootstrap is not enabled in this environment.',
        alreadyBootstrapped: false,
        reenterSensitiveHint: true,
      };
    }

    if (err.status === 403) {
      const alreadyBootstrapped = /already been completed/i.test(err.message);
      return {
        status: 403,
        code: err.code,
        kind: 'forbidden',
        message: alreadyBootstrapped
          ? 'Initial Super Admin bootstrap has already been completed. This setup page can no longer be used.'
          : err.message || 'Bootstrap request was rejected.',
        alreadyBootstrapped,
        reenterSensitiveHint: !alreadyBootstrapped,
      };
    }

    if (err.status === 400 || err.status === 409) {
      return {
        status: err.status,
        code: err.code,
        kind: 'validation',
        message: err.message || 'Bootstrap validation failed.',
        alreadyBootstrapped: false,
        reenterSensitiveHint: true,
      };
    }

    return {
      status: err.status,
      code: err.code,
      kind: 'server',
      message: 'Server error while processing bootstrap request. Please try again.',
      alreadyBootstrapped: false,
      reenterSensitiveHint: true,
    };
  }

  return {
    status: 0,
    code: 'UNEXPECTED_ERROR',
    kind: 'server',
    message: 'An unexpected error occurred while submitting the bootstrap request.',
    alreadyBootstrapped: false,
    reenterSensitiveHint: true,
  };
}

export function createBootstrapSubmitter(requestFn: BootstrapRequestFn = apiRequest) {
  let inFlight = false;

  return {
    isInFlight: () => inFlight,
    async submit(
      payload: ValidatedAdminBootstrapPayload,
    ): Promise<{ data: AdminBootstrapData; requestId: string }> {
      if (inFlight) {
        throw {
          status: 409,
          code: 'DUPLICATE_REQUEST',
          message: 'A bootstrap request is already in progress. Please wait.',
        };
      }

      inFlight = true;
      try {
        return await requestFn<AdminBootstrapData>('/admin/bootstrap', {
          method: 'POST',
          headers: {
            'X-Bootstrap-Secret': payload.bootstrapSecret,
          },
          body: JSON.stringify({
            name: payload.name,
            email: payload.email,
            password: payload.password,
          }),
        });
      } finally {
        inFlight = false;
      }
    },
  };
}

export async function executeBootstrapSubmission(
  input: AdminBootstrapFormInput,
  submitter: ReturnType<typeof createBootstrapSubmitter>,
  callbacks: {
    isMounted: () => boolean;
    onStart: () => void;
    onClearSensitiveInputs: () => void;
    onValidationError: (error: BootstrapErrorInfo) => void;
    onSuccess: (response: { data: AdminBootstrapData; requestId: string }) => void;
    onApiError: (error: BootstrapErrorInfo) => void;
    onFinish: () => void;
  },
): Promise<void> {
  const validation = validateAdminBootstrapInput(input);
  if (!validation.ok) {
    callbacks.onValidationError({
      status: 400,
      code: 'VALIDATION_ERROR',
      kind: 'validation',
      message: validation.message,
      alreadyBootstrapped: false,
      reenterSensitiveHint: false,
    });
    return;
  }

  callbacks.onStart();

  try {
    const response = await submitter.submit(validation.payload);
    if (!callbacks.isMounted()) return;
    callbacks.onClearSensitiveInputs();
    callbacks.onSuccess(response);
  } catch (err) {
    if (!callbacks.isMounted()) return;
    callbacks.onClearSensitiveInputs();
    callbacks.onApiError(classifyBootstrapError(err));
  } finally {
    if (callbacks.isMounted()) {
      callbacks.onFinish();
    }
  }
}
