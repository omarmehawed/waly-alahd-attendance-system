// =============================================================================
// §03 Retired Direct Cloud ADMS Service Stub
// -----------------------------------------------------------------------------
// Direct cloud ADMS runtime, heartbeats, command polling, and persistent logging
// are disabled per Final Architecture Freeze (§03).
// Historical ADMS raw events and metadata in PostgreSQL remain 100% preserved.
// =============================================================================

const RETIRED_RESPONSE = {
  status: 410,
  body: "ADMS_RETIRED: Direct cloud ADMS acquisition is retired (§03).\n",
};

export const admsState = {
  invalidateAll(): void {
    // no-op: ADMS runtime retired
  },
  async flushHeartbeatsToDb(): Promise<{ flushed: number }> {
    return { flushed: 0 };
  },
  getDiagnostics() {
    return {
      admsRetired: true,
      activeHeartbeats: [],
      retiredTraffic: [],
    };
  },
};

export async function handleAdmsHandshakeGet(_params?: {
  serial?: string | null;
  ipAddress?: string | null;
}) {
  return RETIRED_RESPONSE;
}

export async function handleAdmsGetRequest(_params?: {
  serial?: string | null;
  info?: string | null;
  ipAddress?: string | null;
}) {
  return RETIRED_RESPONSE;
}

export async function handleAdmsCdataPost(_params?: {
  serial?: string | null;
  table?: string | null;
  rawBody?: string;
  ipAddress?: string | null;
}) {
  return RETIRED_RESPONSE;
}

export async function handleAdmsDeviceCmdPost(_params?: {
  serial?: string | null;
  rawBody?: string;
}) {
  return RETIRED_RESPONSE;
}
