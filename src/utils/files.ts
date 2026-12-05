import { Path as SpinalPath, Lst, File as SpinalFile, Ptr, Directory, Path } from "spinal-core-connectorjs_type";
import { SPINAL_RELATION_PTR_LST_TYPE, SpinalContext, SpinalNode } from "spinal-env-viewer-graph-service";
import { FileExplorer } from "../Models/FileExplorer";
import { DIRECTORY_MODEL_TYPE, DIRECTORY_NODE_TYPE, FILE_MODEL_TYPE, FILE_NODE_TYPE, TO_FILE_RELATION, TO_FOLDER_RELATION, TO_ROOT_DIRECTORY_RELATION } from "../Models/constants";
import { fileFormat, FilesArgType, IFileBufferInfo, IFileFormattedInfo } from "../interfaces";
import axiosRetry from "axios-retry";
import axios from "axios";
import { SpinalDocument } from "../models_spinalcom/SpinalDocument";
import VersionUtils from "./versionUtils";
import { FileVersion } from "../models_spinalcom/FileVersion";
import { Readable } from "stream";
import * as spinalCore from "spinal-core-connectorjs";
import SpinalDocumentary from "../Models/Documentary";

// Error carrying an HTTP-like status code: the API routes send "error.code" as the response status.
export function createDocumentaryError(message: string, code: number): Error & { code: number } {
	const error = new Error(message) as Error & { code: number };
	error.code = code;
	return error;
}

export async function convertFileToSpinalDocument(files: FilesArgType, chunkSize: number = -1): Promise<(SpinalDocument | SpinalFile)[]> {
	const isFileList = typeof FileList !== "undefined" && files instanceof FileList;
	if (!isFileList && !Array.isArray(files)) files = [files];

	const res: (SpinalDocument | SpinalFile)[] = [];

	// Check every new file before creating anything: an empty file has no chunk, so its version would have no content.
	const buffers = new Map<number, Buffer>();
	for (let i = 0; i < files.length; i++) {
		const element = files[i];
		if (element instanceof SpinalNode || element instanceof SpinalFile || element instanceof SpinalDocument) continue;

		const buffer = await convertFileToBuffer(element);
		if (buffer.length === 0) throw createDocumentaryError(`The file "${element?.name}" is empty: empty files cannot be stored.`, 400);
		buffers.set(i, buffer);
	}

	for (let i = 0; i < files.length; i++) {
		const element = files[i];

		// If the element is already a SpinalNode, we try to get its file model and add it to the result if it exists
		if (element instanceof SpinalNode) {
			const fileModel = await getFileModelFromNode(element);
			if (fileModel) res.push(fileModel);
			continue;
		}

		// If the element is already a SpinalDocument or SpinalFile, we add it to the result and ensure it has a node
		if (element instanceof SpinalFile || element instanceof SpinalDocument) {
			res.push(element);
			await createorGetFileNode(element);
			continue;
		}

		// let filePath: SpinalPath | undefined;

		// if (element.buffer) filePath = new SpinalPath(element.buffer, FileExplorer.getMimeType(element.name));
		// else filePath = new SpinalPath(element, FileExplorer.getMimeType(element.name));

		const hashes = await VersionUtils.getInstance().convertFileToHashes(buffers.get(i) ?? element, [], chunkSize);
		const fileVersion = new FileVersion({ version: 1, hashes });
		let file = new SpinalDocument(element.name, fileVersion, { model_type: FILE_MODEL_TYPE });

		res.push(file);
	}

	return res;
}

export async function convertFileToBuffer(file: any): Promise<Buffer> {
	// Checked first: a Buffer (or any typed array) also has a "buffer" property, the whole underlying
	// ArrayBuffer, which can be a shared memory pool much larger than the data.
	if (Buffer.isBuffer(file)) return file;
	if (ArrayBuffer.isView(file)) return Buffer.from(file.buffer, file.byteOffset, file.byteLength);

	const buffer = file.buffer || file.data || file;

	if (Buffer.isBuffer(buffer)) return buffer;
	let arrayBuffer = buffer instanceof ArrayBuffer ? buffer : await buffer.arrayBuffer();

	return Buffer.from(arrayBuffer);
}

export function addSpinalDocumentAsNodeChild(parentNode: SpinalNode, spinalDocumentNode: SpinalNode, relationName: string, contextNode?: SpinalContext): Promise<SpinalNode> {
	let prom;
	if (contextNode) prom = parentNode.addChildInContext(spinalDocumentNode, relationName, SPINAL_RELATION_PTR_LST_TYPE, contextNode);
	else prom = parentNode.addChild(spinalDocumentNode, relationName, SPINAL_RELATION_PTR_LST_TYPE);

	return prom.then(async (result) => {
		if (parentNode.getType().get() == DIRECTORY_NODE_TYPE) {
			const childSpinalDocument = await getFileModelFromNode(spinalDocumentNode);
			if (!childSpinalDocument) return result;

			await _addFileNodeToDirectory(parentNode, childSpinalDocument as SpinalDocument);
		}

		return result;
	});
}

export async function getFileModelFromNode(node: SpinalNode | SpinalDocument | SpinalFile): Promise<SpinalDocument | SpinalFile | undefined> {
	if (node instanceof SpinalDocument || node instanceof SpinalFile) return node;

	const file = await node.getElement(true);
	return file;
}

async function _addFileNodeToDirectory(directoryNode: SpinalNode, file: SpinalDocument | SpinalFile): Promise<Lst | undefined> {
	let spinalDocument = await getFileModelFromNode(directoryNode);
	if (!spinalDocument) return;

	let directory: Lst | Directory | undefined = await getDirectoryElement(spinalDocument);

	if (directory) directory.push(file);

	return directory;
}

async function getDirectoryElement(spinalDocument: SpinalDocument | SpinalFile): Promise<Lst | Directory | undefined> {
	const isDirectory = spinalDocument._info?.model_type?.get() == DIRECTORY_MODEL_TYPE;
	if (!isDirectory) return;

	return new Promise<Lst | Directory | undefined>((resolve) => {
		spinalDocument._ptr.load((element: Lst | Directory) => {
			resolve(element);
		});
	});
}

export async function getFilesFromDirectory(directoryNode: SpinalFile | SpinalDocument): Promise<(SpinalDocument | SpinalFile)[]> {
	const directory = await getDirectoryElement(directoryNode); // Get the directory element (Lst or Directory) from the SpinalDocument
	const res: (SpinalDocument | SpinalFile)[] = [];

	if (!directory) return res;

	for (let i = 0; i < directory.length; i++) {
		const element = directory[i];
		res.push(element);
	}

	return res;
}

export async function createorGetFileNode(file: SpinalDocument | SpinalFile | SpinalNode): Promise<SpinalNode> {
	if (file instanceof SpinalNode) return file;

	if (file instanceof SpinalDocument) return file.createNode();
	if (!file._info?.node) return createAndAddNodeToFile(file);

	return new Promise((resolve) => file._info.node.load((node: SpinalNode) => resolve(node)));
}

function createAndAddNodeToFile(file: SpinalFile): SpinalNode {
	const isDirectory = file._info?.model_type?.get() == DIRECTORY_MODEL_TYPE;
	const type = isDirectory ? DIRECTORY_NODE_TYPE : FILE_NODE_TYPE;
	const name = file.name.get();

	const node = new SpinalNode(name, type, file);

	file._info.add_attr({ node: new Ptr(node) });

	return node;
}

export async function _getFileChildren(file: SpinalDocument | SpinalFile, parentNode: SpinalNode): Promise<{ file: SpinalDocument; parent: SpinalNode }[]> {
	const children = await getFilesFromDirectory(file);
	const res = [];
	for (const child of children) {
		res.push({ file: child as SpinalDocument, parent: parentNode });
	}
	return res;
}

export async function _getFileAttributes(file: SpinalDocument | SpinalFile): Promise<{ name: string; nodeType: string; relationName: string }> {
	const name = file.name.get();
	const isDirectory = file._info?.model_type?.get() == DIRECTORY_MODEL_TYPE;
	const nodeType = isDirectory ? DIRECTORY_NODE_TYPE : FILE_NODE_TYPE;
	const relationName = nodeType == DIRECTORY_NODE_TYPE ? TO_FOLDER_RELATION : TO_FILE_RELATION;

	return { name, nodeType, relationName };
}

export async function _getFileAsBuffer(file: SpinalDocument | SpinalNode | SpinalFile, hubUrl: string = ""): Promise<Buffer> {
	if (file instanceof SpinalNode) file = (await getFileModelFromNode(file)) as SpinalDocument | SpinalFile;

	if (file instanceof SpinalDocument) return file.getCurrentVersionAsBuffer(hubUrl);

	return new Promise((resolve, reject) => {
		file._ptr.load((element: SpinalPath) => {
			getPathData(element, hubUrl).then(resolve, reject);
		});
	});
}

/**
 * The session of the connection for a file read (X-Spinal-Session), for the hubs that ask for it (SpinalHub 4.3.0 and
 * later with --files-need-session): given by pathFileRequest of spinal-core-connectorjs 2.6.0 and later. With an older
 * connector, or no connection yet, no header: the request is the same as before.
 */
function hubFileHeaders(serverId: number | undefined): { [name: string]: string } {
	const pathFileRequest = (spinalCore as any).pathFileRequest;
	if (typeof pathFileRequest !== "function" || serverId === undefined) return {};
	try {
		return pathFileRequest(serverId).headers || {};
	} catch (e) {
		return {};
	}
}

export async function getPathData(pathModel: Path, hubUrl: string = ""): Promise<Buffer> {
	await waitUntilPathIsLoaded(pathModel);
	const dynamicId = pathModel._server_id;
	if (hubUrl.endsWith("/")) hubUrl = hubUrl.slice(0, -1);

	const path = `${hubUrl}/sceen/_?u=${dynamicId}`;
	const client = axios.create({ baseURL: hubUrl });
	axiosRetry(client as any, { retries: 5, retryDelay: axiosRetry.exponentialDelay });
	return client.get(path, { responseType: "arraybuffer", headers: hubFileHeaders(dynamicId) }).then((response) => {
		return Buffer.from(response.data);
		// return new Uint8Array(response.data);
	});
}

export async function convertFileInTreeToSpecialFormat(startNode: SpinalNode | SpinalDocument | SpinalFile, format?: fileFormat, hubUrl: string = "", onlyFiles: boolean = false): Promise<IFileFormattedInfo[]> {
	// An item stored in several directories is listed once per path. A directory is only skipped when it
	// is one of its own ancestors on the current path, which is what would make the walk endless.
	const queue: { path: string; file: SpinalDocument | SpinalFile; ancestors: Set<number> }[] = (await getStarterQueue(startNode)).map((item) => ({ ...item, ancestors: new Set<number>() }));
	const filesBuffers: IFileFormattedInfo[] = [];
	const alreadyProcessed = new Set<string>();

	while (queue.length > 0) {
		const itemToProcess = queue.shift();
		if (!itemToProcess) continue;

		const { path, file, ancestors } = itemToProcess;
		const serverId: number = (file._server_id as number) || 0;
		const key = `${serverId}|${path}`;

		if (alreadyProcessed.has(key) || ancestors.has(serverId)) continue;
		alreadyProcessed.add(key);

		const data = await convertFileToSpecialFormat(file, format, hubUrl);
		const isDirectory = file._info.model_type?.get() == DIRECTORY_MODEL_TYPE;

		// If the current file is not a directory or if we want to include files, we add it to the result
		if (!onlyFiles || (onlyFiles && !isDirectory)) {
			filesBuffers.push({ path, ...data });
		}

		// If the current file is a directory, we get its children and add them to the queue for processing
		if (isDirectory) {
			const children = await getFilesFromDirectory(file);
			const childAncestors = new Set(ancestors).add(serverId);

			for (const child of children) {
				queue.push({ path: `${path}/${child.name.get()}`, file: child as SpinalDocument, ancestors: childAncestors });
			}
		}
	}

	return filesBuffers;
}

function bufferToStream(buffer: Buffer): NodeJS.ReadableStream {
	const stream = new Readable();
	stream.push(buffer);
	stream.push(null);
	return stream;
}

export async function convertFileToSpecialFormat(file: SpinalNode | SpinalDocument | SpinalFile, format?: fileFormat, hubUrl: string = ""): Promise<{ name: string; serverId: number; nodeId?: number; data: Buffer | string | NodeJS.ReadableStream }> {
	const name = file instanceof SpinalNode ? file.getName().get() : file.name.get();
	const fileType = file instanceof SpinalNode ? file.getType().get() : file._info.model_type?.get();

	const isDirectory = fileType == DIRECTORY_MODEL_TYPE;
	const fileData: any = { name, serverId: file._server_id as number, nodeId: await _getFileNodeId(file), type: isDirectory ? DIRECTORY_NODE_TYPE : FILE_NODE_TYPE };

	if (!isDirectory && format) {
		const buffer = await _getFileAsBuffer(file, hubUrl);
		fileData.data = format == "base64" ? buffer.toString("base64") : format == "stream" ? bufferToStream(buffer) : buffer;
	}

	return fileData;
}

// Dynamic id of the file's graph node, used by the graph routes and views (serverId is the file model's id).
// Undefined for a legacy File, which has no node. An empty pointer is not loaded: the hub never answers it.
async function _getFileNodeId(file: SpinalNode | SpinalDocument | SpinalFile): Promise<number | undefined> {
	if (file instanceof SpinalNode) return file._server_id as number;
	if (!(file instanceof SpinalDocument)) return undefined;

	const nodePtr = (file._info as any)?.node;
	if (!nodePtr || (!nodePtr.data?.model && !nodePtr.data?.value)) return undefined;
	const node = await file.getNode();
	return (node?._server_id as number) ?? undefined;
}

export async function convertTreeToFileBuffers(startNode: SpinalNode | SpinalDocument | SpinalFile, hubUrl: string = ""): Promise<IFileBufferInfo[]> {
	return convertFileInTreeToSpecialFormat(startNode, "buffer", hubUrl, true).then((files) => {
		return files.map((file) => {
			return { name: file.name, path: file.path, buffer: file.data as Buffer };
		});
	});
}

async function getStarterQueue(startNode: SpinalNode | SpinalDocument | SpinalFile): Promise<{ path: string; file: SpinalDocument | SpinalFile }[]> {
	if (!(startNode instanceof SpinalNode)) startNode = await createorGetFileNode(startNode);

	const queue: { node: SpinalNode; path: string }[] = [{ node: startNode, path: startNode.getName().get() }];
	const res: { path: string; file: SpinalDocument | SpinalFile }[] = [];
	// A node reached twice (shared child or cycle in the graph) is processed once, so the walk always ends.
	const visited = new Set<SpinalNode>();

	while (queue.length > 0) {
		const data = queue.shift();
		if (!data) continue;

		const { node, path } = data;
		if (visited.has(node)) continue;
		visited.add(node);

		const type = node.getType().get();
		if (type == FILE_NODE_TYPE || type == DIRECTORY_NODE_TYPE) {
			res.push({ path, file: (await getFileModelFromNode(node)) as SpinalDocument | SpinalFile });
		}

		const children = await node.getChildren([TO_FILE_RELATION, TO_FOLDER_RELATION]);

		for (const child of children) {
			queue.push({ node: child, path: `${path}/${child.getName().get()}` });
		}
	}

	return res;
}

export async function _getOrCreateRootNode(node: SpinalNode, createIfNotExist: boolean = true): Promise<SpinalNode | null> {
	const children = await node.getChildren([TO_ROOT_DIRECTORY_RELATION]);
	if (children.length > 0) {
		try {
			await convertOldFilesToSpinalDocument(children[0]);
		} catch (error) {
			// The legacy files stay readable by the old tools; a failed conversion must not block the read.
			console.error("Failed to convert legacy files to SpinalDocument", error);
		}
		return children[0];
	}

	if (!createIfNotExist) return null;

	const name = node.getName().get() + "_root_directory";

	const file = new SpinalDocument(name, new Lst(), { model_type: DIRECTORY_MODEL_TYPE, icon: "folder" });
	const directoryNode = await createorGetFileNode(file);

	await node.addChild(directoryNode, TO_ROOT_DIRECTORY_RELATION, SPINAL_RELATION_PTR_LST_TYPE);
	return directoryNode;
}

// Root directory of a node's files: the node another node points to through "hasFiles", which is how
// _getOrCreateRootNode finds it, whatever its format ("<name>_root_directory" or the legacy "[Files]").
// Synchronous: reads node.parents without loading anything. Removing a relation leaves an empty list,
// hence the length check.
export function isRootDirectoryNode(node: SpinalNode): boolean {
	const rootParents = node.parents.getElement(TO_ROOT_DIRECTORY_RELATION);
	return !!rootParents && rootParents.length > 0;
}

/**
 * Detaches a file or directory node from one parent.
 * @param {boolean} [clearOrphanDirectory=true] When the detached directory has no parent left, cut its relations.
 * Must be false when the directory is moved, otherwise it loses its content.
 * @returns {Promise<boolean>} True when the graph relation was removed.
 */
export async function removeFileNodeFromParent(parentNode: SpinalNode, fileNode: SpinalNode | SpinalDocument | SpinalFile, clearOrphanDirectory: boolean = true): Promise<boolean> {
	try {
		if (fileNode instanceof SpinalDocument || fileNode instanceof SpinalFile) {
			fileNode = await createorGetFileNode(fileNode);
		}

		const isDirectory = fileNode.getType().get() == DIRECTORY_NODE_TYPE;
		const relationName = isDirectory ? TO_FOLDER_RELATION : TO_FILE_RELATION;
		await parentNode.removeChild(fileNode, relationName, SPINAL_RELATION_PTR_LST_TYPE);

		// If the parent node is a directory, we also remove the file from its directory list.
		// The graph relation is the reference: a file missing from the list is not a failure.
		if (parentNode.getType().get() == DIRECTORY_NODE_TYPE) {
			await SpinalDocumentary.removeFileFromDirectory(parentNode, fileNode);
			return true;
		}

		// if fileNode is a directory, and it has no parents, we remove it from its children
		if (isDirectory && clearOrphanDirectory) {
			const parents = await fileNode.getParents([TO_FILE_RELATION, TO_FOLDER_RELATION]);
			if (parents.length == 0) await fileNode._removeFromChildren();
		}

		return true;
	} catch (error) {
		return false;
	}
}

export function isFileVersion(fileVersion: any): fileVersion is FileVersion {
	return fileVersion?.constructor?.name == "FileVersion";
}

// Maximum time to wait for a file content (Path) to be stored on the hub.
const PATH_UPLOAD_TIMEOUT_MS = 60000;
const PATH_POLL_INTERVAL_MS = 100;
// Paths that already timed out in this process: the next reads fail at once instead of waiting again.
const _incompletePaths = new WeakSet<Path>();

function _isPathStoredOnHub(pathModel: Path): boolean {
	const serverId = pathModel._server_id;
	// Temporary ids, used until the hub answers, are not multiples of 4.
	const hasHubId = typeof serverId === "number" && serverId > 0 && (serverId & 3) === 0;
	return hasHubId && pathModel.remaining.get() <= 0;
}

function _createIncompletePathError(): Error {
	return createDocumentaryError("The file content is not available on the hub: its upload is incomplete or failed.", 503);
}

// Resolves when the content of the Path can be downloaded from the hub. Rejects (code 503) when the upload
// failed or never ended, instead of waiting forever: the connector only logs a failed upload.
async function waitUntilPathIsLoaded(pathModel: Path): Promise<boolean> {
	if (!pathModel || !pathModel.remaining) throw createDocumentaryError("Invalid file content (Path) model.", 500);
	if (_isPathStoredOnHub(pathModel)) return true;

	// No local data waiting to be sent: this process cannot complete the upload.
	const hasPendingLocalData = pathModel.file != null;
	if (!hasPendingLocalData || _incompletePaths.has(pathModel)) throw _createIncompletePathError();

	return new Promise((resolve, reject) => {
		const startTime = Date.now();
		const check = () => {
			try {
				if (_isPathStoredOnHub(pathModel)) {
					_incompletePaths.delete(pathModel);
					resolve(true);
					return;
				}

				if (Date.now() - startTime >= PATH_UPLOAD_TIMEOUT_MS) {
					_incompletePaths.add(pathModel);
					reject(_createIncompletePathError());
					return;
				}

				setTimeout(check, PATH_POLL_INTERVAL_MS);
			} catch (error) {
				reject(error);
			}
		};
		check();
	});
}

// Conversions in progress, by root directory node: concurrent reads share the same conversion.
const _legacyConversions = new WeakMap<SpinalNode, Promise<boolean>>();

/**
 * Makes the legacy files of a node ("[Files]" node holding a Directory of File, as written by the Studio)
 * readable as SpinalDocument, without modifying the legacy Directory: the old tools keep seeing them.
 * Each legacy File gets a SpinalDocument linked to the root directory node; its first version points to the
 * same Path, so the content is not copied. The File is then marked with "_info.spinalDocument" (pointer to the
 * document), which makes the conversion run once per file, even if the document is later removed.
 */
function convertOldFilesToSpinalDocument(node: SpinalNode): Promise<boolean> {
	const pending = _legacyConversions.get(node);
	if (pending) return pending;

	const conversion = _convertOldFilesToSpinalDocument(node).finally(() => _legacyConversions.delete(node));
	_legacyConversions.set(node, conversion);
	return conversion;
}

async function _convertOldFilesToSpinalDocument(node: SpinalNode): Promise<boolean> {
	const directoryElement = await node.getElement(true);
	// Only the legacy format holds a list of files; a new root directory holds a SpinalDocument.
	if (!(directoryElement instanceof Lst)) return false;

	const linkedIds = new Set<string>();
	for (const child of await node.getChildren([TO_FILE_RELATION])) linkedIds.add(child.getId().get());

	const linkChild = async (fileNode: SpinalNode) => {
		if (linkedIds.has(fileNode.getId().get())) return;
		await node.addChild(fileNode, TO_FILE_RELATION, SPINAL_RELATION_PTR_LST_TYPE);
		linkedIds.add(fileNode.getId().get());
	};

	let documentsByPathId: Map<number, SpinalDocument> | null = null;
	let converted = false;

	for (let i = 0; i < directoryElement.length; i++) {
		const element = directoryElement[i];

		if (element instanceof SpinalDocument) {
			await linkChild(await createorGetFileNode(element));
			continue;
		}

		if (!(element instanceof SpinalFile) || !element._info) continue;
		if ((element._info as any).spinalDocument) continue; // Already converted.

		// Only files whose content is a Path can be converted; anything else is left as is.
		// An empty pointer is never answered by the hub, so it is not loaded.
		const ptr = element._ptr;
		if (!ptr || (!ptr.data?.model && !ptr.data?.value)) continue;
		const filePath = await new Promise<any>((resolve) => ptr.load((model: any) => resolve(model)));
		if (!(filePath instanceof Path)) continue;

		// Files converted before the marker existed: a linked document already shares this Path.
		if (!documentsByPathId) documentsByPathId = await _getLinkedDocumentsByPathId(node);
		const pathId = filePath._server_id;
		const hasPathId = typeof pathId === "number";
		let document = hasPathId ? documentsByPathId.get(pathId) : undefined;

		if (!document) {
			const fakeVersion = await FileVersion.createFakeFileVersionInstance(element);
			if (!fakeVersion) continue;

			const info = element._info.get() as { [key: string]: any };
			for (const key of ["node", "spinalDocument", "remaining", "to_upload"]) delete info[key];
			info.model_type = FILE_MODEL_TYPE;

			document = new SpinalDocument(element.name.get(), fakeVersion, info);
			if (hasPathId) documentsByPathId.set(pathId, document);
		}

		await linkChild(await createorGetFileNode(document));
		(element._info as any).add_attr({ spinalDocument: new Ptr(document) });
		converted = true;
	}

	return converted;
}

async function _getLinkedDocumentsByPathId(rootNode: SpinalNode): Promise<Map<number, SpinalDocument>> {
	const res = new Map<number, SpinalDocument>();
	const children = await rootNode.getChildren([TO_FILE_RELATION]);

	for (const child of children) {
		const document = await getFileModelFromNode(child);
		if (!(document instanceof SpinalDocument) || !document.hashes) continue;

		for (let i = 0; i < document.hashes.length; i++) {
			const pathId = document.hashes[i]?.path?._server_id;
			if (typeof pathId === "number" && !res.has(pathId)) res.set(pathId, document);
		}
	}

	return res;
}

export async function _getRootNodeParent(node: SpinalNode): Promise<SpinalNode[]> {
	const parents = await node.getParents([TO_FOLDER_RELATION, TO_FILE_RELATION]);

	const result: SpinalNode[] = [];
	for (const parent of parents) {
		if (isRootDirectoryNode(parent)) {
			const grandParents = await parent.getParents([TO_ROOT_DIRECTORY_RELATION]);
			// Keep the directory itself if its owner cannot be resolved.
			result.push(...(grandParents.length > 0 ? grandParents : [parent]));
		} else {
			result.push(parent);
		}
	}
	return result;
}

export async function getNodeParentsInContext(node: SpinalNode, context: SpinalContext, relationNames?: string[]): Promise<SpinalNode[]> {
	const parents = await node.getParents(relationNames);
	// Ids are compared only when defined: nodes not yet synchronized with the hub have none.
	return parents.filter((parent) => parent === context || parent.belongsToContext(context) || (typeof context._server_id !== "undefined" && parent._server_id === context._server_id));
}
