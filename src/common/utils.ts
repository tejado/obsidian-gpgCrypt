import { normalizePath } from "obsidian";

export function isGpgKey(keyId: string): boolean {
	return /^[A-Fa-f0-9]{1,32}$/.test(keyId);
}


// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function _log(...args: any[]) {
	if (process.env.DEBUG) {
		const stack = new Error().stack;
		if (stack) {
			const match = /\((.*):(\d+):\d+\)$/.exec(stack.split("\n")[2]);
			if (match) {
				const [, file, line] = match;
				const fileName = file.split("/").pop();
				console.log(`[${fileName}:${line}]`, ...args);
			} else {
				console.log(stack, ...args);
			}
		} else {
			console.log(...args);
		}
	}
}

export function changeFileExtMdToGpg(filename: string): string {
	return filename.replace(/\.md$/, ".gpg");
}

export function changeFileExtGpgToMd(filename: string): string {
	return filename.replace(/\.gpg$/, ".md");
}

/** Returns whether a file extension is supported by the encryption commands. */
export function isEncryptableFile(file: { extension: string }): boolean {
	const extension = file.extension.toLowerCase();
	return extension === "md" || extension === "gpg";
}

/** Returns whether a path is equal to or below another path. */
export function isPathOrDescendant(path: string, parentPath: string): boolean {
	const normalizedPath = normalizePath(path);
	const normalizedParentPath = normalizePath(parentPath);
	return normalizedPath === normalizedParentPath || (
		normalizedParentPath !== "/" && normalizedPath.startsWith(`${normalizedParentPath}/`)
	);
}

/** Replaces a path prefix while preserving the descendant suffix. */
export function replacePathPrefix(path: string, oldPrefix: string, newPrefix: string): string {
	const normalizedPath = normalizePath(path);
	const normalizedOldPrefix = normalizePath(oldPrefix);
	const normalizedNewPrefix = normalizePath(newPrefix);
	if (normalizedPath === normalizedOldPrefix) {
		return normalizedNewPrefix;
	}

	const suffix = normalizedPath.slice(normalizedOldPrefix.length + 1);
	return normalizePath(`${normalizedNewPrefix}/${suffix}`);
}

/** Removes entries for a path and all of its descendants from a map. */
export function deletePathPrefixedEntries<T>(map: Map<string, T>, path: string): boolean {
	let changed = false;
	for (const knownPath of map.keys()) {
		if (isPathOrDescendant(knownPath, path)) {
			map.delete(knownPath);
			changed = true;
		}
	}
	return changed;
}

/** Moves entries for a path and all descendants to a new path prefix. */
export function movePathPrefixedEntries<T>(map: Map<string, T>, oldPath: string, newPath: string): boolean {
	const movedEntries = [...map.entries()].filter(([path]) => isPathOrDescendant(path, oldPath));
	if (movedEntries.length === 0) {
		return false;
	}

	for (const knownPath of map.keys()) {
		if (isPathOrDescendant(knownPath, newPath)) {
			map.delete(knownPath);
		}
	}
	for (const [knownPath] of movedEntries) {
		map.delete(knownPath);
	}
	for (const [knownPath, value] of movedEntries) {
		map.set(replacePathPrefix(knownPath, oldPath, newPath), value);
	}

	return true;
}
