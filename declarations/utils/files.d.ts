/// <reference types="node" />
/// <reference types="node" />
/// <reference types="node" />
import { File as SpinalFile, Path } from "spinal-core-connectorjs_type";
import { SpinalContext, SpinalNode } from "spinal-env-viewer-graph-service";
import { fileFormat, FilesArgType, IFileBufferInfo, IFileFormattedInfo } from "../interfaces";
import { SpinalDocument } from "../models_spinalcom/SpinalDocument";
import { FileVersion } from "../models_spinalcom/FileVersion";
export declare function createDocumentaryError(message: string, code: number): Error & {
    code: number;
};
export declare function convertFileToSpinalDocument(files: FilesArgType, chunkSize?: number): Promise<(SpinalDocument | SpinalFile)[]>;
export declare function convertFileToBuffer(file: any): Promise<Buffer>;
export declare function addSpinalDocumentAsNodeChild(parentNode: SpinalNode, spinalDocumentNode: SpinalNode, relationName: string, contextNode?: SpinalContext): Promise<SpinalNode>;
export declare function getFileModelFromNode(node: SpinalNode | SpinalDocument | SpinalFile): Promise<SpinalDocument | SpinalFile | undefined>;
export declare function getFilesFromDirectory(directoryNode: SpinalFile | SpinalDocument): Promise<(SpinalDocument | SpinalFile)[]>;
export declare function createorGetFileNode(file: SpinalDocument | SpinalFile | SpinalNode): Promise<SpinalNode>;
export declare function _getFileChildren(file: SpinalDocument | SpinalFile, parentNode: SpinalNode): Promise<{
    file: SpinalDocument;
    parent: SpinalNode;
}[]>;
export declare function _getFileAttributes(file: SpinalDocument | SpinalFile): Promise<{
    name: string;
    nodeType: string;
    relationName: string;
}>;
export declare function _getFileAsBuffer(file: SpinalDocument | SpinalNode | SpinalFile, hubUrl?: string): Promise<Buffer>;
export declare function getPathData(pathModel: Path, hubUrl?: string): Promise<Buffer>;
export declare function convertFileInTreeToSpecialFormat(startNode: SpinalNode | SpinalDocument | SpinalFile, format?: fileFormat, hubUrl?: string, onlyFiles?: boolean): Promise<IFileFormattedInfo[]>;
export declare function convertFileToSpecialFormat(file: SpinalNode | SpinalDocument | SpinalFile, format?: fileFormat, hubUrl?: string): Promise<{
    name: string;
    serverId: number;
    nodeId?: number;
    data: Buffer | string | NodeJS.ReadableStream;
}>;
export declare function convertTreeToFileBuffers(startNode: SpinalNode | SpinalDocument | SpinalFile, hubUrl?: string): Promise<IFileBufferInfo[]>;
export declare function _getOrCreateRootNode(node: SpinalNode, createIfNotExist?: boolean): Promise<SpinalNode | null>;
export declare function isRootDirectoryNode(node: SpinalNode): boolean;
/**
 * Detaches a file or directory node from one parent.
 * @param {boolean} [clearOrphanDirectory=true] When the detached directory has no parent left, cut its relations.
 * Must be false when the directory is moved, otherwise it loses its content.
 * @returns {Promise<boolean>} True when the graph relation was removed.
 */
export declare function removeFileNodeFromParent(parentNode: SpinalNode, fileNode: SpinalNode | SpinalDocument | SpinalFile, clearOrphanDirectory?: boolean): Promise<boolean>;
export declare function isFileVersion(fileVersion: any): fileVersion is FileVersion;
export declare function _getRootNodeParent(node: SpinalNode): Promise<SpinalNode[]>;
export declare function getNodeParentsInContext(node: SpinalNode, context: SpinalContext, relationNames?: string[]): Promise<SpinalNode[]>;
