// =============================================================================
// §03 Direct Cloud ADMS Gateway Retired
// =============================================================================
// Standalone public ADMS gateway process is retired in favor of:
//   - Method A: ZKTeco Devices -> Local ZKBio Time -> Local Sync Agent -> Server
//   - Method B: ZKTeco Devices -> USB Flash Drive -> Manual File Import
// =============================================================================

export function createAdmsHttpServer() {
  throw new Error(
    "ADMS_RETIRED: Direct cloud ADMS gateway runtime has been retired (§03).",
  );
}

const isDirect = process.argv[1]?.includes("adms-gateway");
if (isDirect) {
  console.log(
    "ADMS gateway is retired per Final Architecture Freeze (§03). Exiting cleanly.",
  );
  process.exit(0);
}
