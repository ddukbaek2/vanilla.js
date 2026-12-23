//==============================================================================
// 3D 내비게이션 메시 초안 내보내기 목록. (experimental.js 가 이 파일 하나를 다시 내보낸다)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 굽기(NavigationMeshSettings3D, NavigationMeshSource3D, NavigationMesh3D, NavigationMeshBuilder3D), 찾기(NavigationMesh3D 의 findPath, raycast 들),
//   건너뛰는 이음(NavigationLinkDefinition3D), 무리(NavigationCrowd3D), 확인용 선분(NavigationDebugDraw3D).
// - 하는 일은 유니티의 NavMesh 와 NavMeshAgent, 언리얼의 내비게이션 시스템, 고도의 NavigationServer3D 와 같은 갈래다.
//==============================================================================

/**
 * @example <caption>메시를 굽고 길을 찾고 저장하기</caption>
 * import { Vector3 } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const source = new Experimental.NavigationMeshSource3D();
 * source.addShape(Experimental.Box3D.makeBox(20, 0.5, 20), Vector3.create(0, -0.5, 0));
 * const mesh = Experimental.NavigationMesh3D.build(new Experimental.NavigationMeshSettings3D(), source);
 * const path = mesh.findPath(Vector3.create(-15, 0, -15), Vector3.create(15, 0, 15), new Experimental.NavigationQueryFilter3D());
 * const bytes = mesh.toBytes();
 * const loaded = Experimental.NavigationMesh3D.fromBytes(bytes);
 * console.log(path.points.length, loaded.getPolygonCount() === mesh.getPolygonCount()); // 2 true
 */

export { NAVIGATION3D_MAXIMUM_AREAS, NavigationArea3D, NavigationMeshSettings3D } from "./navigationsettings3d.js";
export { NavigationMeshSource3D } from "./navigationmeshsource3d.js";
export { NavigationQueryFilter3D, NavigationPoint3D, NavigationPathStatus3D, NavigationPathPoint3D, NavigationPath3D, NavigationRaycastResult3D, NavigationEdgeResult3D } from "./navigationquery3d.js";
export { NavigationLinkDefinition3D, NavigationMesh3D, NavigationMeshBuilder3D } from "./navigationmesh3d.js";
export { NavigationAgentState3D, NavigationAgentDefinition3D, NavigationAgent3D, NavigationCrowd3D } from "./navigationcrowd3d.js";
export { NavigationDebugDraw3D } from "./navigationdebugdraw3d.js";
