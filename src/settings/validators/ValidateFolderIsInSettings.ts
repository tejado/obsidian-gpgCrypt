import { IValidator, ValidationError } from "./IValidator";
import { Settings } from "../Settings";
import { normalizePath } from "obsidian";

/** Returns whether a path matches a configured encryption folder. */
export function isPathInEncryptionScope(filePath: string, foldersToEncrypt: string[] | undefined): boolean {
	const normalizedFilePath = normalizePath(filePath);
	return foldersToEncrypt?.some((folder) => {
		const normalizedFolder = normalizePath(folder);
		if (normalizedFolder === "/") {
			return false;
		}
		return folder === filePath || normalizedFilePath.startsWith(`${normalizedFolder}/`);
	}) ?? false;
}

export class FolderInSettingValidator implements IValidator<string> {
	constructor(private readonly settings: Settings) {}

	validate(filePath: string) {
		if (this.settings.encryptAll || isPathInEncryptionScope(filePath, this.settings.foldersToEncrypt)) {
			return this;
		}

		throw new ValidationError(
			"FolderInSettingValidator", "This folder isn't in your path.",
			filePath + " folder not in path, ignoring."
		);
	}
}
