import { Workbench } from "@/components/Workbench";

export default function Home() {
  return (
    <>
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-baseline justify-between gap-x-6 gap-y-1 px-5 py-3">
          <span className="text-sm font-semibold tracking-tight text-slate-900">Portal Trace</span>
          <span className="text-xs text-slate-600">
            Capture files are analyzed in this browser tab. AI ranking receives endpoint structure and your workflow text, not field values.
          </span>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-5 py-6">
        <Workbench />
      </main>
    </>
  );
}
