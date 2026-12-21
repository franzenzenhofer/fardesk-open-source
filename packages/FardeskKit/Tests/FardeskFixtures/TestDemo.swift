import FardeskDemo
import FardeskStore
import FardeskTestDaemon

extension AppModel {
    /// A demo model for a test. Its scratch folder is in the test run folder, so it goes when the test process exits,
    /// also when the test never calls `endDemo()` (#439).
    public static func makeTestDemo(
        world: DemoWorld, firstPageRows: Int = AppModelConfiguration.defaultFirstPageRows
    ) -> AppModel {
        makeDemo(world: world, firstPageRows: firstPageRows, scratchBase: TestRunFolder.root)
    }
}
