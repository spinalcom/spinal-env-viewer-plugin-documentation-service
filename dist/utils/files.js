"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getNodeParentsInContext = exports._getRootNodeParent = exports.isFileVersion = exports.removeFileNodeFromParent = exports.isRootDirectoryNode = exports._getOrCreateRootNode = exports.convertTreeToFileBuffers = exports.convertFileToSpecialFormat = exports.convertFileInTreeToSpecialFormat = exports.getPathData = exports._getFileAsBuffer = exports._getFileAttributes = exports._getFileChildren = exports.createorGetFileNode = exports.getFilesFromDirectory = exports.getFileModelFromNode = exports.addSpinalDocumentAsNodeChild = exports.convertFileToBuffer = exports.convertFileToSpinalDocument = exports.createDocumentaryError = void 0;
const spinal_core_connectorjs_type_1 = require("spinal-core-connectorjs_type");
const spinal_env_viewer_graph_service_1 = require("spinal-env-viewer-graph-service");
const constants_1 = require("../Models/constants");
const axios_retry_1 = require("axios-retry");
const axios_1 = require("axios");
const SpinalDocument_1 = require("../models_spinalcom/SpinalDocument");
const versionUtils_1 = require("./versionUtils");
const FileVersion_1 = require("../models_spinalcom/FileVersion");
const stream_1 = require("stream");
const spinalCore = require("spinal-core-connectorjs");
const Documentary_1 = require("../Models/Documentary");
// Error carrying an HTTP-like status code: the API routes send "error.code" as the response status.
function createDocumentaryError(message, code) {
    const error = new Error(message);
    error.code = code;
    return error;
}
exports.createDocumentaryError = createDocumentaryError;
async function convertFileToSpinalDocument(files, chunkSize = -1) {
    const isFileList = typeof FileList !== "undefined" && files instanceof FileList;
    if (!isFileList && !Array.isArray(files))
        files = [files];
    const res = [];
    // Check every new file before creating anything: an empty file has no chunk, so its version would have no content.
    const buffers = new Map();
    for (let i = 0; i < files.length; i++) {
        const element = files[i];
        if (element instanceof spinal_env_viewer_graph_service_1.SpinalNode || element instanceof spinal_core_connectorjs_type_1.File || element instanceof SpinalDocument_1.SpinalDocument)
            continue;
        const buffer = await convertFileToBuffer(element);
        if (buffer.length === 0)
            throw createDocumentaryError(`The file "${element?.name}" is empty: empty files cannot be stored.`, 400);
        buffers.set(i, buffer);
    }
    for (let i = 0; i < files.length; i++) {
        const element = files[i];
        // If the element is already a SpinalNode, we try to get its file model and add it to the result if it exists
        if (element instanceof spinal_env_viewer_graph_service_1.SpinalNode) {
            const fileModel = await getFileModelFromNode(element);
            if (fileModel)
                res.push(fileModel);
            continue;
        }
        // If the element is already a SpinalDocument or SpinalFile, we add it to the result and ensure it has a node
        if (element instanceof spinal_core_connectorjs_type_1.File || element instanceof SpinalDocument_1.SpinalDocument) {
            res.push(element);
            await createorGetFileNode(element);
            continue;
        }
        // let filePath: SpinalPath | undefined;
        // if (element.buffer) filePath = new SpinalPath(element.buffer, FileExplorer.getMimeType(element.name));
        // else filePath = new SpinalPath(element, FileExplorer.getMimeType(element.name));
        const hashes = await versionUtils_1.default.getInstance().convertFileToHashes(buffers.get(i) ?? element, [], chunkSize);
        const fileVersion = new FileVersion_1.FileVersion({ version: 1, hashes });
        let file = new SpinalDocument_1.SpinalDocument(element.name, fileVersion, { model_type: constants_1.FILE_MODEL_TYPE });
        res.push(file);
    }
    return res;
}
exports.convertFileToSpinalDocument = convertFileToSpinalDocument;
async function convertFileToBuffer(file) {
    // Checked first: a Buffer (or any typed array) also has a "buffer" property, the whole underlying
    // ArrayBuffer, which can be a shared memory pool much larger than the data.
    if (Buffer.isBuffer(file))
        return file;
    if (ArrayBuffer.isView(file))
        return Buffer.from(file.buffer, file.byteOffset, file.byteLength);
    const buffer = file.buffer || file.data || file;
    if (Buffer.isBuffer(buffer))
        return buffer;
    let arrayBuffer = buffer instanceof ArrayBuffer ? buffer : await buffer.arrayBuffer();
    return Buffer.from(arrayBuffer);
}
exports.convertFileToBuffer = convertFileToBuffer;
function addSpinalDocumentAsNodeChild(parentNode, spinalDocumentNode, relationName, contextNode) {
    let prom;
    if (contextNode)
        prom = parentNode.addChildInContext(spinalDocumentNode, relationName, spinal_env_viewer_graph_service_1.SPINAL_RELATION_PTR_LST_TYPE, contextNode);
    else
        prom = parentNode.addChild(spinalDocumentNode, relationName, spinal_env_viewer_graph_service_1.SPINAL_RELATION_PTR_LST_TYPE);
    return prom.then(async (result) => {
        if (parentNode.getType().get() == constants_1.DIRECTORY_NODE_TYPE) {
            const childSpinalDocument = await getFileModelFromNode(spinalDocumentNode);
            if (!childSpinalDocument)
                return result;
            await _addFileNodeToDirectory(parentNode, childSpinalDocument);
        }
        return result;
    });
}
exports.addSpinalDocumentAsNodeChild = addSpinalDocumentAsNodeChild;
async function getFileModelFromNode(node) {
    if (node instanceof SpinalDocument_1.SpinalDocument || node instanceof spinal_core_connectorjs_type_1.File)
        return node;
    const file = await node.getElement(true);
    return file;
}
exports.getFileModelFromNode = getFileModelFromNode;
async function _addFileNodeToDirectory(directoryNode, file) {
    let spinalDocument = await getFileModelFromNode(directoryNode);
    if (!spinalDocument)
        return;
    let directory = await getDirectoryElement(spinalDocument);
    if (directory)
        directory.push(file);
    return directory;
}
async function getDirectoryElement(spinalDocument) {
    const isDirectory = spinalDocument._info?.model_type?.get() == constants_1.DIRECTORY_MODEL_TYPE;
    if (!isDirectory)
        return;
    return new Promise((resolve) => {
        spinalDocument._ptr.load((element) => {
            resolve(element);
        });
    });
}
async function getFilesFromDirectory(directoryNode) {
    const directory = await getDirectoryElement(directoryNode); // Get the directory element (Lst or Directory) from the SpinalDocument
    const res = [];
    if (!directory)
        return res;
    for (let i = 0; i < directory.length; i++) {
        const element = directory[i];
        res.push(element);
    }
    return res;
}
exports.getFilesFromDirectory = getFilesFromDirectory;
async function createorGetFileNode(file) {
    if (file instanceof spinal_env_viewer_graph_service_1.SpinalNode)
        return file;
    if (file instanceof SpinalDocument_1.SpinalDocument)
        return file.createNode();
    if (!file._info?.node)
        return createAndAddNodeToFile(file);
    return new Promise((resolve) => file._info.node.load((node) => resolve(node)));
}
exports.createorGetFileNode = createorGetFileNode;
function createAndAddNodeToFile(file) {
    const isDirectory = file._info?.model_type?.get() == constants_1.DIRECTORY_MODEL_TYPE;
    const type = isDirectory ? constants_1.DIRECTORY_NODE_TYPE : constants_1.FILE_NODE_TYPE;
    const name = file.name.get();
    const node = new spinal_env_viewer_graph_service_1.SpinalNode(name, type, file);
    file._info.add_attr({ node: new spinal_core_connectorjs_type_1.Ptr(node) });
    return node;
}
async function _getFileChildren(file, parentNode) {
    const children = await getFilesFromDirectory(file);
    const res = [];
    for (const child of children) {
        res.push({ file: child, parent: parentNode });
    }
    return res;
}
exports._getFileChildren = _getFileChildren;
async function _getFileAttributes(file) {
    const name = file.name.get();
    const isDirectory = file._info?.model_type?.get() == constants_1.DIRECTORY_MODEL_TYPE;
    const nodeType = isDirectory ? constants_1.DIRECTORY_NODE_TYPE : constants_1.FILE_NODE_TYPE;
    const relationName = nodeType == constants_1.DIRECTORY_NODE_TYPE ? constants_1.TO_FOLDER_RELATION : constants_1.TO_FILE_RELATION;
    return { name, nodeType, relationName };
}
exports._getFileAttributes = _getFileAttributes;
async function _getFileAsBuffer(file, hubUrl = "") {
    if (file instanceof spinal_env_viewer_graph_service_1.SpinalNode)
        file = (await getFileModelFromNode(file));
    if (file instanceof SpinalDocument_1.SpinalDocument)
        return file.getCurrentVersionAsBuffer(hubUrl);
    return new Promise((resolve, reject) => {
        file._ptr.load((element) => {
            getPathData(element, hubUrl).then(resolve, reject);
        });
    });
}
exports._getFileAsBuffer = _getFileAsBuffer;
/**
 * The session of the connection for a file read (X-Spinal-Session), for the hubs that ask for it (SpinalHub 4.3.0 and
 * later with --files-need-session): given by pathFileRequest of spinal-core-connectorjs 2.6.0 and later. With an older
 * connector, or no connection yet, no header: the request is the same as before.
 */
function hubFileHeaders(serverId) {
    const pathFileRequest = spinalCore.pathFileRequest;
    if (typeof pathFileRequest !== "function" || serverId === undefined)
        return {};
    try {
        return pathFileRequest(serverId).headers || {};
    }
    catch (e) {
        return {};
    }
}
async function getPathData(pathModel, hubUrl = "") {
    await waitUntilPathIsLoaded(pathModel);
    const dynamicId = pathModel._server_id;
    if (hubUrl.endsWith("/"))
        hubUrl = hubUrl.slice(0, -1);
    const path = `${hubUrl}/sceen/_?u=${dynamicId}`;
    const client = axios_1.default.create({ baseURL: hubUrl });
    (0, axios_retry_1.default)(client, { retries: 5, retryDelay: axios_retry_1.default.exponentialDelay });
    return client.get(path, { responseType: "arraybuffer", headers: hubFileHeaders(dynamicId) }).then((response) => {
        return Buffer.from(response.data);
        // return new Uint8Array(response.data);
    });
}
exports.getPathData = getPathData;
async function convertFileInTreeToSpecialFormat(startNode, format, hubUrl = "", onlyFiles = false) {
    // An item stored in several directories is listed once per path. A directory is only skipped when it
    // is one of its own ancestors on the current path, which is what would make the walk endless.
    const queue = (await getStarterQueue(startNode)).map((item) => ({ ...item, ancestors: new Set() }));
    const filesBuffers = [];
    const alreadyProcessed = new Set();
    while (queue.length > 0) {
        const itemToProcess = queue.shift();
        if (!itemToProcess)
            continue;
        const { path, file, ancestors } = itemToProcess;
        const serverId = file._server_id || 0;
        const key = `${serverId}|${path}`;
        if (alreadyProcessed.has(key) || ancestors.has(serverId))
            continue;
        alreadyProcessed.add(key);
        const data = await convertFileToSpecialFormat(file, format, hubUrl);
        const isDirectory = file._info.model_type?.get() == constants_1.DIRECTORY_MODEL_TYPE;
        // If the current file is not a directory or if we want to include files, we add it to the result
        if (!onlyFiles || (onlyFiles && !isDirectory)) {
            filesBuffers.push({ path, ...data });
        }
        // If the current file is a directory, we get its children and add them to the queue for processing
        if (isDirectory) {
            const children = await getFilesFromDirectory(file);
            const childAncestors = new Set(ancestors).add(serverId);
            for (const child of children) {
                queue.push({ path: `${path}/${child.name.get()}`, file: child, ancestors: childAncestors });
            }
        }
    }
    return filesBuffers;
}
exports.convertFileInTreeToSpecialFormat = convertFileInTreeToSpecialFormat;
function bufferToStream(buffer) {
    const stream = new stream_1.Readable();
    stream.push(buffer);
    stream.push(null);
    return stream;
}
async function convertFileToSpecialFormat(file, format, hubUrl = "") {
    const name = file instanceof spinal_env_viewer_graph_service_1.SpinalNode ? file.getName().get() : file.name.get();
    const fileType = file instanceof spinal_env_viewer_graph_service_1.SpinalNode ? file.getType().get() : file._info.model_type?.get();
    const isDirectory = fileType == constants_1.DIRECTORY_MODEL_TYPE;
    const fileData = { name, serverId: file._server_id, nodeId: await _getFileNodeId(file), type: isDirectory ? constants_1.DIRECTORY_NODE_TYPE : constants_1.FILE_NODE_TYPE };
    if (!isDirectory && format) {
        const buffer = await _getFileAsBuffer(file, hubUrl);
        fileData.data = format == "base64" ? buffer.toString("base64") : format == "stream" ? bufferToStream(buffer) : buffer;
    }
    return fileData;
}
exports.convertFileToSpecialFormat = convertFileToSpecialFormat;
// Dynamic id of the file's graph node, used by the graph routes and views (serverId is the file model's id).
// Undefined for a legacy File, which has no node. An empty pointer is not loaded: the hub never answers it.
async function _getFileNodeId(file) {
    if (file instanceof spinal_env_viewer_graph_service_1.SpinalNode)
        return file._server_id;
    if (!(file instanceof SpinalDocument_1.SpinalDocument))
        return undefined;
    const nodePtr = file._info?.node;
    if (!nodePtr || (!nodePtr.data?.model && !nodePtr.data?.value))
        return undefined;
    const node = await file.getNode();
    return node?._server_id ?? undefined;
}
async function convertTreeToFileBuffers(startNode, hubUrl = "") {
    return convertFileInTreeToSpecialFormat(startNode, "buffer", hubUrl, true).then((files) => {
        return files.map((file) => {
            return { name: file.name, path: file.path, buffer: file.data };
        });
    });
}
exports.convertTreeToFileBuffers = convertTreeToFileBuffers;
async function getStarterQueue(startNode) {
    if (!(startNode instanceof spinal_env_viewer_graph_service_1.SpinalNode))
        startNode = await createorGetFileNode(startNode);
    const queue = [{ node: startNode, path: startNode.getName().get() }];
    const res = [];
    // A node reached twice (shared child or cycle in the graph) is processed once, so the walk always ends.
    const visited = new Set();
    while (queue.length > 0) {
        const data = queue.shift();
        if (!data)
            continue;
        const { node, path } = data;
        if (visited.has(node))
            continue;
        visited.add(node);
        const type = node.getType().get();
        if (type == constants_1.FILE_NODE_TYPE || type == constants_1.DIRECTORY_NODE_TYPE) {
            res.push({ path, file: (await getFileModelFromNode(node)) });
        }
        const children = await node.getChildren([constants_1.TO_FILE_RELATION, constants_1.TO_FOLDER_RELATION]);
        for (const child of children) {
            queue.push({ node: child, path: `${path}/${child.getName().get()}` });
        }
    }
    return res;
}
async function _getOrCreateRootNode(node, createIfNotExist = true) {
    const children = await node.getChildren([constants_1.TO_ROOT_DIRECTORY_RELATION]);
    if (children.length > 0) {
        try {
            await convertOldFilesToSpinalDocument(children[0]);
        }
        catch (error) {
            // The legacy files stay readable by the old tools; a failed conversion must not block the read.
            console.error("Failed to convert legacy files to SpinalDocument", error);
        }
        return children[0];
    }
    if (!createIfNotExist)
        return null;
    const name = node.getName().get() + "_root_directory";
    const file = new SpinalDocument_1.SpinalDocument(name, new spinal_core_connectorjs_type_1.Lst(), { model_type: constants_1.DIRECTORY_MODEL_TYPE, icon: "folder" });
    const directoryNode = await createorGetFileNode(file);
    await node.addChild(directoryNode, constants_1.TO_ROOT_DIRECTORY_RELATION, spinal_env_viewer_graph_service_1.SPINAL_RELATION_PTR_LST_TYPE);
    return directoryNode;
}
exports._getOrCreateRootNode = _getOrCreateRootNode;
// Root directory of a node's files: the node another node points to through "hasFiles", which is how
// _getOrCreateRootNode finds it, whatever its format ("<name>_root_directory" or the legacy "[Files]").
// Synchronous: reads node.parents without loading anything. Removing a relation leaves an empty list,
// hence the length check.
function isRootDirectoryNode(node) {
    const rootParents = node.parents.getElement(constants_1.TO_ROOT_DIRECTORY_RELATION);
    return !!rootParents && rootParents.length > 0;
}
exports.isRootDirectoryNode = isRootDirectoryNode;
/**
 * Detaches a file or directory node from one parent.
 * @param {boolean} [clearOrphanDirectory=true] When the detached directory has no parent left, cut its relations.
 * Must be false when the directory is moved, otherwise it loses its content.
 * @returns {Promise<boolean>} True when the graph relation was removed.
 */
async function removeFileNodeFromParent(parentNode, fileNode, clearOrphanDirectory = true) {
    try {
        if (fileNode instanceof SpinalDocument_1.SpinalDocument || fileNode instanceof spinal_core_connectorjs_type_1.File) {
            fileNode = await createorGetFileNode(fileNode);
        }
        const isDirectory = fileNode.getType().get() == constants_1.DIRECTORY_NODE_TYPE;
        const relationName = isDirectory ? constants_1.TO_FOLDER_RELATION : constants_1.TO_FILE_RELATION;
        await parentNode.removeChild(fileNode, relationName, spinal_env_viewer_graph_service_1.SPINAL_RELATION_PTR_LST_TYPE);
        // If the parent node is a directory, we also remove the file from its directory list.
        // The graph relation is the reference: a file missing from the list is not a failure.
        if (parentNode.getType().get() == constants_1.DIRECTORY_NODE_TYPE) {
            await Documentary_1.default.removeFileFromDirectory(parentNode, fileNode);
            return true;
        }
        // if fileNode is a directory, and it has no parents, we remove it from its children
        if (isDirectory && clearOrphanDirectory) {
            const parents = await fileNode.getParents([constants_1.TO_FILE_RELATION, constants_1.TO_FOLDER_RELATION]);
            if (parents.length == 0)
                await fileNode._removeFromChildren();
        }
        return true;
    }
    catch (error) {
        return false;
    }
}
exports.removeFileNodeFromParent = removeFileNodeFromParent;
function isFileVersion(fileVersion) {
    return fileVersion?.constructor?.name == "FileVersion";
}
exports.isFileVersion = isFileVersion;
// Maximum time to wait for a file content (Path) to be stored on the hub.
const PATH_UPLOAD_TIMEOUT_MS = 60000;
const PATH_POLL_INTERVAL_MS = 100;
// Paths that already timed out in this process: the next reads fail at once instead of waiting again.
const _incompletePaths = new WeakSet();
function _isPathStoredOnHub(pathModel) {
    const serverId = pathModel._server_id;
    // Temporary ids, used until the hub answers, are not multiples of 4.
    const hasHubId = typeof serverId === "number" && serverId > 0 && (serverId & 3) === 0;
    return hasHubId && pathModel.remaining.get() <= 0;
}
function _createIncompletePathError() {
    return createDocumentaryError("The file content is not available on the hub: its upload is incomplete or failed.", 503);
}
// Resolves when the content of the Path can be downloaded from the hub. Rejects (code 503) when the upload
// failed or never ended, instead of waiting forever: the connector only logs a failed upload.
async function waitUntilPathIsLoaded(pathModel) {
    if (!pathModel || !pathModel.remaining)
        throw createDocumentaryError("Invalid file content (Path) model.", 500);
    if (_isPathStoredOnHub(pathModel))
        return true;
    // No local data waiting to be sent: this process cannot complete the upload.
    const hasPendingLocalData = pathModel.file != null;
    if (!hasPendingLocalData || _incompletePaths.has(pathModel))
        throw _createIncompletePathError();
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
            }
            catch (error) {
                reject(error);
            }
        };
        check();
    });
}
// Conversions in progress, by root directory node: concurrent reads share the same conversion.
const _legacyConversions = new WeakMap();
/**
 * Makes the legacy files of a node ("[Files]" node holding a Directory of File, as written by the Studio)
 * readable as SpinalDocument, without modifying the legacy Directory: the old tools keep seeing them.
 * Each legacy File gets a SpinalDocument linked to the root directory node; its first version points to the
 * same Path, so the content is not copied. The File is then marked with "_info.spinalDocument" (pointer to the
 * document), which makes the conversion run once per file, even if the document is later removed.
 */
function convertOldFilesToSpinalDocument(node) {
    const pending = _legacyConversions.get(node);
    if (pending)
        return pending;
    const conversion = _convertOldFilesToSpinalDocument(node).finally(() => _legacyConversions.delete(node));
    _legacyConversions.set(node, conversion);
    return conversion;
}
async function _convertOldFilesToSpinalDocument(node) {
    const directoryElement = await node.getElement(true);
    // Only the legacy format holds a list of files; a new root directory holds a SpinalDocument.
    if (!(directoryElement instanceof spinal_core_connectorjs_type_1.Lst))
        return false;
    const linkedIds = new Set();
    for (const child of await node.getChildren([constants_1.TO_FILE_RELATION]))
        linkedIds.add(child.getId().get());
    const linkChild = async (fileNode) => {
        if (linkedIds.has(fileNode.getId().get()))
            return;
        await node.addChild(fileNode, constants_1.TO_FILE_RELATION, spinal_env_viewer_graph_service_1.SPINAL_RELATION_PTR_LST_TYPE);
        linkedIds.add(fileNode.getId().get());
    };
    let documentsByPathId = null;
    let converted = false;
    for (let i = 0; i < directoryElement.length; i++) {
        const element = directoryElement[i];
        if (element instanceof SpinalDocument_1.SpinalDocument) {
            await linkChild(await createorGetFileNode(element));
            continue;
        }
        if (!(element instanceof spinal_core_connectorjs_type_1.File) || !element._info)
            continue;
        if (element._info.spinalDocument)
            continue; // Already converted.
        // Only files whose content is a Path can be converted; anything else is left as is.
        // An empty pointer is never answered by the hub, so it is not loaded.
        const ptr = element._ptr;
        if (!ptr || (!ptr.data?.model && !ptr.data?.value))
            continue;
        const filePath = await new Promise((resolve) => ptr.load((model) => resolve(model)));
        if (!(filePath instanceof spinal_core_connectorjs_type_1.Path))
            continue;
        // Files converted before the marker existed: a linked document already shares this Path.
        if (!documentsByPathId)
            documentsByPathId = await _getLinkedDocumentsByPathId(node);
        const pathId = filePath._server_id;
        const hasPathId = typeof pathId === "number";
        let document = hasPathId ? documentsByPathId.get(pathId) : undefined;
        if (!document) {
            const fakeVersion = await FileVersion_1.FileVersion.createFakeFileVersionInstance(element);
            if (!fakeVersion)
                continue;
            const info = element._info.get();
            for (const key of ["node", "spinalDocument", "remaining", "to_upload"])
                delete info[key];
            info.model_type = constants_1.FILE_MODEL_TYPE;
            document = new SpinalDocument_1.SpinalDocument(element.name.get(), fakeVersion, info);
            if (hasPathId)
                documentsByPathId.set(pathId, document);
        }
        await linkChild(await createorGetFileNode(document));
        element._info.add_attr({ spinalDocument: new spinal_core_connectorjs_type_1.Ptr(document) });
        converted = true;
    }
    return converted;
}
async function _getLinkedDocumentsByPathId(rootNode) {
    const res = new Map();
    const children = await rootNode.getChildren([constants_1.TO_FILE_RELATION]);
    for (const child of children) {
        const document = await getFileModelFromNode(child);
        if (!(document instanceof SpinalDocument_1.SpinalDocument) || !document.hashes)
            continue;
        for (let i = 0; i < document.hashes.length; i++) {
            const pathId = document.hashes[i]?.path?._server_id;
            if (typeof pathId === "number" && !res.has(pathId))
                res.set(pathId, document);
        }
    }
    return res;
}
async function _getRootNodeParent(node) {
    const parents = await node.getParents([constants_1.TO_FOLDER_RELATION, constants_1.TO_FILE_RELATION]);
    const result = [];
    for (const parent of parents) {
        if (isRootDirectoryNode(parent)) {
            const grandParents = await parent.getParents([constants_1.TO_ROOT_DIRECTORY_RELATION]);
            // Keep the directory itself if its owner cannot be resolved.
            result.push(...(grandParents.length > 0 ? grandParents : [parent]));
        }
        else {
            result.push(parent);
        }
    }
    return result;
}
exports._getRootNodeParent = _getRootNodeParent;
async function getNodeParentsInContext(node, context, relationNames) {
    const parents = await node.getParents(relationNames);
    // Ids are compared only when defined: nodes not yet synchronized with the hub have none.
    return parents.filter((parent) => parent === context || parent.belongsToContext(context) || (typeof context._server_id !== "undefined" && parent._server_id === context._server_id));
}
exports.getNodeParentsInContext = getNodeParentsInContext;
//# sourceMappingURL=files.js.map