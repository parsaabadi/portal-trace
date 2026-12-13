import { Workbench } from "@/components/Workbench";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8">
      <header>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Portal Trace</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">
          Find the internal API call behind a portal workflow. Load a network capture (HAR) recorded on the customer’s machine and get the
          portal’s endpoints, ranked, with request shapes, auth, prerequisite calls and ready-to-run code.
        </p>
      </header>
      <Workbench />
    </main>
  );
}
