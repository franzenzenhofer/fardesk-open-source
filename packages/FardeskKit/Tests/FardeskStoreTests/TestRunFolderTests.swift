import Darwin
import Foundation
import Testing

@testable import FardeskTestDaemon

/// Swift tests leave nothing in /tmp or the temp folder (#439): see TestRunFolder.
struct TestRunFolderTests {
    @Test func everyTestFolderIsInsideTheRunFolderOfThisProcess() throws {
        #expect(TestRunFolder.root.path == "/tmp/fdr-\(getpid())")
        let folder = try TestRunFolder.folder("fdk-")
        #expect(folder.deletingLastPathComponent().path == TestRunFolder.root.path)
        #expect(folder.lastPathComponent.hasPrefix("fdk-"))
        #expect(FileManager.default.fileExists(atPath: folder.path))
        #expect(try makeTemporaryDirectory().deletingLastPathComponent().path == TestRunFolder.root.path)
    }

    @Test func aPathIsUniqueAndNotCreated() {
        let first = TestRunFolder.path("pairing-", suffix: ".json")
        let second = TestRunFolder.path("pairing-", suffix: ".json")
        #expect(first != second)
        #expect(first.lastPathComponent.hasSuffix(".json"))
        #expect(!FileManager.default.fileExists(atPath: first.path))
    }

    @Test func aSocketPathInsideAFolderStaysUnderTheLimitOfMacOS() throws {
        let socket = try makeTemporaryDirectory().appending(path: "fardesk-daemon.sock").path
        #expect(socket.utf8.count < 104 - 40)
    }

    @Test func aFolderWithReadOnlyFoldersInsideIsRemovedWhole() throws {
        let folder = try TestRunFolder.folder("fds-")
        let locked = folder.appending(path: "drafts/locked", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: locked, withIntermediateDirectories: true)
        try Data("x".utf8).write(to: locked.appending(path: "draft.json"))
        try FileManager.default.setAttributes([.posixPermissions: 0o500], ofItemAtPath: locked.path)
        try FileManager.default.setAttributes([.posixPermissions: 0o500], ofItemAtPath: folder.path)
        removeTemporaryDirectory(folder)
        #expect(!FileManager.default.fileExists(atPath: folder.path))
    }

    @Test func theRunFolderOfAGoneProcessIsDeletedAndALiveOneKept() throws {
        let gone = try goneProcessID()
        let goneFolder = URL(filePath: "/tmp/fdr-\(gone)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: goneFolder.appending(path: "fds-x"), withIntermediateDirectories: true)
        TestRunFolder.removeGoneRuns()
        #expect(!FileManager.default.fileExists(atPath: goneFolder.path))
        #expect(FileManager.default.fileExists(atPath: TestRunFolder.root.path))
    }

    /// The id of a process that has just ended (a real `true` run to its end).
    private func goneProcessID() throws -> pid_t {
        let process = Process()
        process.executableURL = URL(filePath: "/usr/bin/true")
        try process.run()
        process.waitUntilExit()
        #expect(TestRunFolder.isGone(process.processIdentifier))
        return process.processIdentifier
    }
}
