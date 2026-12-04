import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { CloseIcon } from '../ui/Icons';
import type { InvoxUser } from '../../types';

export interface LocationValidationInput {
    authLoading: boolean;
    currentUid: string | null | undefined;
    userProfile: InvoxUser | null | undefined;
    hasResolvedLocation: boolean;
    dismissedForUid: string | null;
}

/**
 * Pure account-specific decision helper for whether the Global Collective
 * Location Missing modal should be displayed.
 *
 * - Waits until auth and Firestore profile loading have completed.
 * - Verifies the loaded profile belongs to the currently authenticated UID.
 * - Never shows when a valid geographic location is configured.
 * - Honors in-session dismissal only for the matching UID without persisting it.
 */
export function shouldShowLocationMissingModal({
    authLoading,
    currentUid,
    userProfile,
    hasResolvedLocation,
    dismissedForUid,
}: LocationValidationInput): boolean {
    if (authLoading) return false;
    if (!currentUid || !userProfile) return false;
    if (userProfile.uid && userProfile.uid !== currentUid) return false;
    if (hasResolvedLocation) return false;
    if (dismissedForUid === currentUid) return false;
    return true;
}

interface LocationMissingModalProps {
    isOpen: boolean;
    onClose: () => void;
    onConfigureLocation: () => void;
}

const FOCUSABLE_SELECTOR =
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const LocationMissingModal: React.FC<LocationMissingModalProps> = ({
    isOpen,
    onClose,
    onConfigureLocation,
}) => {
    const dialogRef = useRef<HTMLDivElement>(null);
    const primaryButtonRef = useRef<HTMLButtonElement>(null);
    const previouslyFocusedRef = useRef<HTMLElement | null>(null);

    // Lock viewport scroll, handle Escape key, manage focus & Tab trap while open
    useEffect(() => {
        if (!isOpen || typeof document === 'undefined') return;

        previouslyFocusedRef.current =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;

        const previousBodyOverflow = document.body.style.overflow;
        const previousHtmlOverflow = document.documentElement.style.overflow;
        document.body.style.overflow = 'hidden';
        document.documentElement.style.overflow = 'hidden';

        // Move keyboard focus into the modal cleanly
        const focusTimer = window.requestAnimationFrame(() => {
            if (primaryButtonRef.current) {
                primaryButtonRef.current.focus();
            } else {
                dialogRef.current?.focus();
            }
        });

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                onClose();
                return;
            }

            if (event.key === 'Tab' && dialogRef.current) {
                const focusables = Array.from(
                    dialogRef.current.querySelectorAll(FOCUSABLE_SELECTOR),
                ) as HTMLElement[];
                if (focusables.length === 0) {
                    event.preventDefault();
                    return;
                }
                const first = focusables[0];
                const last = focusables[focusables.length - 1];
                const active = document.activeElement;

                if (event.shiftKey) {
                    if (active === first || !dialogRef.current.contains(active)) {
                        event.preventDefault();
                        last.focus();
                    }
                } else if (active === last || !dialogRef.current.contains(active)) {
                    event.preventDefault();
                    first.focus();
                }
            }
        };

        document.addEventListener('keydown', handleKeyDown, true);

        return () => {
            window.cancelAnimationFrame(focusTimer);
            document.removeEventListener('keydown', handleKeyDown, true);
            document.body.style.overflow = previousBodyOverflow;
            document.documentElement.style.overflow = previousHtmlOverflow;
            previouslyFocusedRef.current?.focus?.();
        };
    }, [isOpen, onClose]);

    if (!isOpen || typeof document === 'undefined') return null;

    const modalTree = (
        <div
            data-testid="location-missing-modal-root"
            className="fixed inset-0 z-[9999] flex items-center justify-center p-4 sm:p-6 font-mono"
            onClick={onClose}
            onWheel={(e) => e.stopPropagation()}
        >
            {/* Full-viewport translucent dark backdrop with real background blur */}
            <div
                aria-hidden="true"
                data-testid="location-missing-backdrop"
                className="fixed inset-0 bg-black/75 backdrop-blur-md"
            />

            {/* Sharp, centered modal container */}
            <div
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby="location-missing-modal-title"
                aria-describedby="location-missing-modal-desc"
                tabIndex={-1}
                onClick={(e) => e.stopPropagation()}
                className="relative z-10 w-full max-w-[480px] bg-[#0c0c0e] border border-amber-500/45 shadow-lg text-zinc-200 focus:outline-none"
            >
                {/* Thin amber warning top accent bar */}
                <div aria-hidden="true" className="h-[2px] w-full bg-amber-500/80" />

                {/* Modal Header */}
                <div className="flex items-start justify-between gap-4 px-5 pt-5 pb-4 border-b border-zinc-800/90">
                    <div className="min-w-0">
                        <div className="flex items-center gap-2 text-amber-400 text-[11px] font-bold uppercase tracking-widest">
                            <span
                                aria-hidden="true"
                                className="w-2 h-2 bg-amber-400 flex-shrink-0"
                            />
                            <h2 id="location-missing-modal-title" className="truncate">
                                // HOST_NODE_LOCATION_MISSING
                            </h2>
                        </div>
                        <p className="text-[10px] text-zinc-500 uppercase tracking-widest mt-1.5">
                            GLOBAL_COLLECTIVE // LOCATION_REQUIRED
                        </p>
                    </div>

                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close location warning dialog"
                        title="Close"
                        className="p-1.5 text-zinc-500 hover:text-white hover:bg-zinc-900 border border-transparent hover:border-zinc-700 focus-visible:outline-none focus-visible:border-amber-400 transition-colors flex-shrink-0 cursor-pointer"
                    >
                        <CloseIcon className="w-4 h-4" />
                    </button>
                </div>

                {/* Modal Body */}
                <div className="px-5 py-5 space-y-5">
                    <p
                        id="location-missing-modal-desc"
                        className="text-xs text-zinc-300 leading-relaxed"
                    >
                        Set your country or city in Settings to anchor network arcs from your profile to connected users across the globe.
                    </p>

                    <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
                        <button
                            ref={primaryButtonRef}
                            type="button"
                            onClick={onConfigureLocation}
                            className="w-full sm:w-auto px-4 py-2.5 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/60 hover:border-amber-400 focus-visible:outline-none focus-visible:border-amber-300 text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer"
                        >
                            Configure Location →
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );

    return createPortal(modalTree, document.body);
};

export default LocationMissingModal;
