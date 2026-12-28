//==============================================================================
// 초안에서 정식이 된 이름의 옛 경로 시험. (node tests/experimental/promotednames.test.mjs)
// - src/experimental/experimental.js 로 부르던 2D 물리, 3D 물리, 길 찾기의 이름이 그대로 있고, 진입점(import.js)의 것과 같은 클래스다.
// - 러스트 판 src/experimental/mod.rs 의 promoted_names_keep_their_paths 와 같은 뜻이다.
//==============================================================================
import * as Engine from "../../import.js";
import * as Experimental from "../../src/experimental/experimental.js";
import { check, finish } from "../testcheck.mjs";

// 0.4.4 까지 초안으로 낸 이름.
const NAME_LIST = [
	"AABB2D", "PhysicsMath2D", "Rotation2D", "ShapeType2D", "Circle2D", "Capsule2D", "Segment2D", "Polygon2D", "PHYSICS2D_MAXIMUM_POLYGON_VERTICES",
	"BodyId2D", "ShapeId2D", "JointId2D", "BodyType2D", "BodyDefinition2D", "Body2D", "CollisionFilter2D", "QueryFilter2D", "ShapeDefinition2D", "ChainDefinition2D", "Shape2D", "JointType2D",
	"DistanceJointDefinition2D", "WeldJointDefinition2D", "WheelJointDefinition2D", "Joint2D", "WorldDefinition2D", "ContactEvent2D", "SensorEvent2D", "RayResult2D", "PhysicsWorld2D", "PhysicsDebugDraw2D", "RigidBody2D",
	"AABB3D", "DynamicTree3D", "PhysicsMath3D", "InertiaTensor3D", "ShapeType3D", "Sphere3D", "Capsule3D", "Box3D", "ConvexHull3D", "TriangleMesh3D", "HeightField3D", "PHYSICS3D_MAXIMUM_HULL_VERTICES",
	"BodyId3D", "ShapeId3D", "JointId3D", "BodyType3D", "MotionLock3D", "BodyDefinition3D", "Body3D", "CollisionFilter3D", "QueryFilter3D", "ShapeDefinition3D", "Shape3D", "JointType3D",
	"DistanceJointDefinition3D", "BallJointDefinition3D", "HingeJointDefinition3D", "SliderJointDefinition3D", "WeldJointDefinition3D", "WheelJointDefinition3D", "Joint3D",
	"WorldDefinition3D", "ContactEvent3D", "ContactHitEvent3D", "SensorEvent3D", "RayResult3D", "ShapeCastResult3D", "ClosestPointResult3D", "PhysicsWorld3D",
	"PhysicsDebugLine3D", "PhysicsDebugContact3D", "PhysicsDebugDraw3D", "CharacterCollision3D", "CharacterHit3D", "CharacterController3D",
	"NAVIGATION3D_MAXIMUM_AREAS", "NavigationArea3D", "NavigationMeshSettings3D", "NavigationMeshSource3D", "NavigationQueryFilter3D", "NavigationPoint3D", "NavigationPathStatus3D", "NavigationPathPoint3D",
	"NavigationPath3D", "NavigationRaycastResult3D", "NavigationEdgeResult3D", "NavigationLinkDefinition3D", "NavigationMesh3D", "NavigationMeshBuilder3D",
	"NavigationAgentState3D", "NavigationAgentDefinition3D", "NavigationAgent3D", "NavigationCrowd3D", "NavigationDebugDraw3D",
];
for (const name of NAME_LIST) {
	check(Experimental[name] !== undefined && Experimental[name] === Engine[name], "옛 경로의 " + name);
}
// 정식이 되며 바뀐 이름은 옛 경로에 옛 이름으로도 있다.
for (const [oldName, newName] of [["DynamicTree", "DynamicTree2D"], ["RevoluteJointDefinition2D", "HingeJointDefinition2D"]]) {
	check(Experimental[oldName] !== undefined && Experimental[oldName] === Engine[newName], "옛 이름 " + oldName);
	check(Engine[oldName] === undefined, "진입점에는 새 이름만 " + oldName);
}
finish("정식이 된 이름 시험");
