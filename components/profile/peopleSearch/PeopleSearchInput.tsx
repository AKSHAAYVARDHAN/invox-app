import React, { useRef } from 'react';
import { MagnifyingGlassIcon, CloseIcon } from '../../ui/Icons';

interface PeopleSearchInputProps {
    value: string;
    onChange: (value: string) => void;
    onClear: () => void;
    isLoading?: boolean;
    inputId?: string;
}

const PeopleSearchInput: React.FC<PeopleSearchInputProps> = ({
    value,
    onChange,
    onClear,
    isLoading = false,
    inputId = 'invox-people-search-input',
}) => {
    const inputRef = useRef<HTMLInputElement>(null);

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Escape' && value) {
            e.preventDefault();
            onClear();
        }
    };

    const handleClearClick = () => {
        onClear();
        inputRef.current?.focus();
    };

    return (
        <div className="relative flex items-center bg-[#121315] border border-zinc-800 focus-within:border-zinc-600 transition-colors">
            <span
                aria-hidden="true"
                className="pl-3 pr-2 flex items-center justify-center text-zinc-500 flex-shrink-0"
            >
                {isLoading ? (
                    <span className="w-3.5 h-3.5 border border-zinc-600 border-t-emerald-400 animate-spin inline-block" />
                ) : (
                    <MagnifyingGlassIcon className="w-4 h-4" />
                )}
            </span>

            <input
                ref={inputRef}
                id={inputId}
                type="text"
                value={value}
                onChange={(e) => onChange(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Search people, usernames..."
                aria-label="Search people, usernames"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                className="w-full bg-transparent py-2.5 pr-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
            />

            {value.length > 0 && (
                <button
                    type="button"
                    onClick={handleClearClick}
                    aria-label="Clear search"
                    title="Clear search"
                    className="px-2.5 py-2 text-zinc-500 hover:text-zinc-200 focus-visible:outline-none focus-visible:text-white transition-colors flex-shrink-0 cursor-pointer"
                >
                    <CloseIcon className="w-3.5 h-3.5" />
                </button>
            )}
        </div>
    );
};

export default PeopleSearchInput;
