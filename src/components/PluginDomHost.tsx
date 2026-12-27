import React, { useEffect, useRef } from "react";

interface PluginDomHostProps {
  render: (container: HTMLElement) => void | (() => void);
  className?: string;
}

export const PluginDomHost: React.FC<PluginDomHostProps> = ({ render, className }) => {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    el.innerHTML = "";
    const cleanup = render(el);
    return () => {
      try {
        if (typeof cleanup === "function") cleanup();
      } catch {}
      el.innerHTML = "";
    };
  }, [render]);

  return <div ref={hostRef} className={className} />;
};
