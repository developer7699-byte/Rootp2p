import { cn } from '@/lib/utils'

export function Logo({ compact = false, className }: { compact?: boolean; className?: string }) {
  return (
    <div className={cn('group flex items-center gap-2.5 select-none shrink-0', className)}>
      <div className="relative flex items-center justify-center shrink-0">
        <img
          src="/rootp2p-icon.jpg?v=2"
          alt="Root P2P"
          className="h-9 w-9 rounded-xl object-cover shadow-[0_4px_12px_rgba(249,115,22,0.3)] ring-1 ring-orange-400/40 transition-transform duration-200 group-hover:scale-[1.04]"
        />
      </div>

      {!compact && (
        <div className="leading-none">
          <p className="text-[17px] font-black tracking-[-0.03em] text-nx-text flex items-baseline gap-0.5">
            <span>Root</span>
            <span className="bg-gradient-to-r from-orange-500 via-amber-500 to-orange-600 bg-clip-text text-transparent">
              P2P
            </span>
          </p>
          <p className="mt-1 text-[9px] font-bold tracking-[0.16em] uppercase text-nx-muted">
            P2P Liquidity
          </p>
        </div>
      )}
    </div>
  )
}
