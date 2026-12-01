import Link from "next/link";

export default function NotFound() {
  return (
    <div className="card mx-auto max-w-md p-8 text-center">
      <h1 className="text-lg font-semibold">Not found</h1>
      <p className="mt-1 text-sm text-muted">That campaign or invitation does not exist.</p>
      <Link href="/" className="btn btn-primary mt-4">Back to dashboard</Link>
    </div>
  );
}
