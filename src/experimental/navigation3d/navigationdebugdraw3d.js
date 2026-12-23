//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";
import { Vector3 } from "../../base/vector3.js";
import { Color } from "../../base/color.js";
import { PhysicsMath2D } from "../physics2d/physicsmath2d.js";
import { PhysicsDebugLine3D } from "../physics3d/physicsdebugdraw3d.js";
import { NavigationMesh3D } from "./navigationmesh3d.js";
import { NavigationPath3D } from "./navigationquery3d.js";
import { NavigationCrowd3D } from "./navigationcrowd3d.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 원 하나를 나누는 조각 수.
const CIRCLE_SEGMENT_COUNT = 16;
// 선의 색.
const WALL_COLOR = new Color(1.00, 0.35, 0.25, 1);
const EDGE_COLOR = new Color(0.35, 0.60, 0.85, 1);
const BORDER_COLOR = new Color(0.95, 0.85, 0.35, 1);
const DETAIL_COLOR = new Color(0.45, 0.45, 0.50, 1);
const LINK_COLOR = new Color(0.85, 0.45, 0.95, 1);
const PATH_COLOR = new Color(1.00, 1.00, 1.00, 1);
const AGENT_COLOR = new Color(0.40, 0.90, 0.50, 1);
const VELOCITY_COLOR = new Color(1.00, 0.75, 0.30, 1);


//==============================================================================
// 내비게이션의 확인용 선분.
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 선분은 물리의 확인용 선분(PhysicsDebugLine3D)과 같은 것이라 같은 그리기로 그린다. 면과 겹치지 않게 조금 띄운다.
//==============================================================================
/**
 * @example <caption>메시와 길의 선분 뽑기</caption>
 * import { Vector3 } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const source = new Experimental.NavigationMeshSource3D();
 * source.addShape(Experimental.Box3D.makeBox(5, 0.5, 5), Vector3.create(0, -0.5, 0));
 * const mesh = Experimental.NavigationMesh3D.build(new Experimental.NavigationMeshSettings3D(), source);
 * const path = mesh.findPath(Vector3.create(-3, 0, 0), Vector3.create(3, 0, 2), new Experimental.NavigationQueryFilter3D());
 * const lines = Experimental.NavigationDebugDraw3D.getMeshLines(mesh, false);
 * lines.push(...Experimental.NavigationDebugDraw3D.getPathLines(path));
 * console.log(lines.length > 4);
 */
export class NavigationDebugDraw3D extends Object {
	//==============================================================================
	// 메시의 선분 반환. (정적, 벽은 붉게, 다각형 사이는 푸르게, 타일 사이는 노랗게, 이음은 보라로)
	//==============================================================================
	/**
	 * @param { NavigationMesh3D } mesh 메시.
	 * @param { boolean } isDetailIncluded 높이 메시의 선까지 넣을지.
	 * @param { number } lift 띄울 높이. (기본 0.02)
	 * @returns { PhysicsDebugLine3D[] } 선분들.
	 */
	static getMeshLines(mesh, isDetailIncluded, lift = 0.02) {
		const lineList = [];
		for (const tile of mesh.getSortedTiles()) {
			const { data, vertices, detailVertices } = tile;
			for (let polygon = 0; polygon < data.polygonCount; ++polygon) {
				for (let edge = data.polygonStarts[polygon]; edge < data.polygonStarts[polygon + 1]; ++edge) {
					const neighbor = data.polygonNeighbors[edge];
					if (neighbor > polygon) {
						continue;
					}
					const from = data.polygonVertices[edge] * 3;
					const to = data.polygonVertices[tile.getNextIndex(polygon, edge)] * 3;
					let color = EDGE_COLOR;
					if (neighbor === -1) {
						color = WALL_COLOR;
					}
					else if (neighbor < -1) {
						color = BORDER_COLOR;
					}
					lineList.push(new PhysicsDebugLine3D(Vector3.create(vertices[from], vertices[from + 1] + lift, vertices[from + 2]), Vector3.create(vertices[to], vertices[to + 1] + lift, vertices[to + 2]), color));
				}
				if (!isDetailIncluded) {
					continue;
				}
				for (let index = data.detailTriangleStarts[polygon] * 3; index < data.detailTriangleStarts[polygon + 1] * 3; ++index) {
					const from = tile.getDetailPoint(polygon, data.detailTriangles[index]);
					const to = tile.getDetailPoint(polygon, data.detailTriangles[index - index % 3 + (index + 1) % 3]);
					const start = from >= 0 ? Vector3.create(vertices[from], vertices[from + 1] + lift, vertices[from + 2]) : Vector3.create(detailVertices[-1 - from], detailVertices[-from] + lift, detailVertices[1 - from]);
					const end = to >= 0 ? Vector3.create(vertices[to], vertices[to + 1] + lift, vertices[to + 2]) : Vector3.create(detailVertices[-1 - to], detailVertices[-to] + lift, detailVertices[1 - to]);
					lineList.push(new PhysicsDebugLine3D(start, end, DETAIL_COLOR));
				}
			}
		}
		for (let index = 0; index < mesh.getLinkCount(); ++index) {
			const entry = mesh.getLinkEntry(index);
			if (entry.startPoint === null || entry.endPoint === null || !entry.isEnabled) {
				continue;
			}
			const start = entry.startPoint.position;
			const end = entry.endPoint.position;
			const top = System.Math.max(start.y, end.y) + start.distance(end) * 0.25;
			const middle = Vector3.create((start.x + end.x) * 0.5, top, (start.z + end.z) * 0.5);
			lineList.push(new PhysicsDebugLine3D(start, middle, LINK_COLOR));
			lineList.push(new PhysicsDebugLine3D(middle, end, LINK_COLOR));
		}
		return lineList;
	}

	//==============================================================================
	// 길의 선분 반환. (정적)
	//==============================================================================
	/**
	 * @param { NavigationPath3D } path 길.
	 * @param { number } lift 띄울 높이. (기본 0.05)
	 * @returns { PhysicsDebugLine3D[] } 선분들.
	 */
	static getPathLines(path, lift = 0.05) {
		const lineList = [];
		for (let index = 1; index < path.points.length; ++index) {
			const previous = path.points[index - 1];
			const start = previous.position;
			const end = path.points[index].position;
			lineList.push(new PhysicsDebugLine3D(Vector3.create(start.x, start.y + lift, start.z), Vector3.create(end.x, end.y + lift, end.z), previous.linkId !== 0 ? LINK_COLOR : PATH_COLOR));
		}
		return lineList;
	}

	//==============================================================================
	// 무리의 선분 반환. (정적, 에이전트마다 둘레 원과 속도와 남은 길)
	//==============================================================================
	/**
	 * @param { NavigationCrowd3D } crowd 무리.
	 * @param { number } lift 띄울 높이. (기본 0.05)
	 * @returns { PhysicsDebugLine3D[] } 선분들.
	 */
	static getCrowdLines(crowd, lift = 0.05) {
		const lineList = [];
		for (const agentId of crowd.getAgentIds()) {
			const agent = crowd.getAgent(agentId);
			const position = agent.getPosition();
			const radius = agent.getRadius();
			let previous = Vector3.create(position.x + radius, position.y + lift, position.z);
			for (let segment = 1; segment <= CIRCLE_SEGMENT_COUNT; ++segment) {
				const rotation = PhysicsMath2D.computeRotation(2 * System.Math.PI * segment / CIRCLE_SEGMENT_COUNT);
				const next = Vector3.create(position.x + radius * rotation.cosine, position.y + lift, position.z + radius * rotation.sine);
				lineList.push(new PhysicsDebugLine3D(previous, next, AGENT_COLOR));
				previous = next;
			}
			const start = Vector3.create(position.x, position.y + lift, position.z);
			const velocity = agent.getVelocity();
			lineList.push(new PhysicsDebugLine3D(start, start.add(velocity), VELOCITY_COLOR));
			let corner = start;
			for (const point of agent.getCorners()) {
				const next = Vector3.create(point.position.x, point.position.y + lift, point.position.z);
				lineList.push(new PhysicsDebugLine3D(corner, next, point.linkId !== 0 ? LINK_COLOR : PATH_COLOR));
				corner = next;
			}
		}
		return lineList;
	}
}
