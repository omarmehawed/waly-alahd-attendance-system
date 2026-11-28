import { buildOpenApiDocument } from "@/modules/administration/openapi-spec";

export default function ApiDocsPage() {
  const doc = buildOpenApiDocument();
  const paths = Object.entries(doc.paths ?? {});

  return (
    <main className="max-w-6xl mx-auto p-6 space-y-6">
      <header className="border-b border-slate-200 pb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            {doc.info.title} — OpenAPI {doc.openapi}
          </h1>
          <p className="text-sm text-slate-600 mt-1">{doc.info.description}</p>
        </div>
        <a
          href="/api/v1/openapi"
          target="_blank"
          rel="noreferrer"
          className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-semibold"
        >
          Download Raw OpenAPI JSON
        </a>
      </header>

      <div className="space-y-3">
        {paths.map(([routePath, methodsObj]) => {
          const methods = Object.entries(methodsObj ?? {});
          return (
            <div
              key={routePath}
              className="bg-white border border-slate-200 rounded-xl p-4 space-y-2"
            >
              <div className="font-mono text-sm font-bold text-slate-900">
                {routePath}
              </div>
              <div className="space-y-1.5">
                {methods.map(([method, meta]) => {
                  const op = meta as {
                    summary?: string;
                    tags?: string[];
                  };
                  return (
                    <div
                      key={method}
                      className="flex flex-wrap items-center gap-2 text-xs"
                    >
                      <span className="px-2 py-0.5 rounded font-mono uppercase font-bold bg-slate-100 text-slate-800">
                        {method}
                      </span>
                      {op.tags?.[0] && (
                        <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 font-medium">
                          {op.tags[0]}
                        </span>
                      )}
                      <span className="text-slate-700">{op.summary}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </main>
  );
}
