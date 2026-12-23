export function BorderOverlay() {
  return (
    <div
      className="fixed inset-0 pointer-events-none"
      style={{
        border: "4px solid #F43F5E",
        boxShadow: "inset 0 0 14px rgba(244, 63, 94, 0.45)",
      }}
    />
  );
}
