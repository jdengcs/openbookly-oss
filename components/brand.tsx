import Image from "next/image";
import Link from "next/link";

export function OpenbooklyMark({ className = "" }: { className?: string }) {
  return <Image className={`ob-brand-symbol ${className}`.trim()} src="/brand/openbookly-mark.svg" width={64} height={76} alt="" aria-hidden="true" unoptimized />;
}

export function OpenbooklyBrand({ className = "" }: { className?: string }) {
  return <Link href="/" className={`ob-brand-lockup ${className}`.trim()} aria-label="Openbookly home"><OpenbooklyMark /><span className="ob-brand-name">Openbookly</span></Link>;
}
