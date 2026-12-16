export default function DashboardLoading() {
  return (
    <div className="p-6 sm:p-8 space-y-6 animate-fade-in" aria-busy="true" aria-label="Loading page">
      <div className="space-y-3">
        <div className="skeleton h-9 w-64" />
        <div className="skeleton h-4 w-96 max-w-full" />
      </div>
      <div className="grid md:grid-cols-3 gap-6">
        {[...Array(3)].map((_, i) => (
          <div key={i} className="skeleton h-32 w-full" />
        ))}
      </div>
      <div className="grid md:grid-cols-3 gap-4">
        {[...Array(3)].map((_, i) => (
          <div key={i} className="skeleton h-40 w-full" />
        ))}
      </div>
    </div>
  );
}
