import { Workbench } from "@/components/Workbench";

export default function Home() {
  return (
    <>
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto w-full max-w-6xl px-5 py-3">
          <span className="text-sm font-semibold tracking-tight text-slate-900">Portal Trace</span>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-5 py-6">
        <Workbench />
      </main>
    </>
  );
}
