import fs from "node:fs/promises";
import path from "node:path";
import { buildOpenApiDocument } from "../src/modules/administration/openapi-spec";

async function main() {
  const doc = buildOpenApiDocument();
  const outPath = path.join(process.cwd(), "docs", "openapi.json");
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, JSON.stringify(doc, null, 2), "utf8");
  console.log(`Generated OpenAPI 3.1 specification at ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
