//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { addVector, composeMatrix, dotVector, intersectRayPlane, normalizeVector, ONE_VECTOR, readBoundsCornerList, scaleVector, subtractVector, transformPoint, ZERO_VECTOR } from "./scenemath.js";
import { readPlacement, writePlacements } from "./placement.js";
import { ViewportTool } from "./gizmotools.js";
import { createScreenRay, projectPoint } from "./viewcamera.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const VERTEX_REACH = 26; // 꼭짓점을 찾는 거리. (화면의 점)


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 화면의 점이 닿는 표면. (물체의 면 > 바닥(y = 0) > 보는 곳 앞의 허공)
//==============================================================================
/**
 * @param { SceneViewport } viewport - 씬 화면.
 * @param { number } x - 화면의 점.
 * @param { number } y - 화면의 점.
 * @param { Function } isIgnored - (이름) => boolean. 뺄 물체.
 * @returns { { point: Array<number>, normal: Array<number> } } 닿은 자리와 바깥쪽.
 */
export function findSurface(viewport, x, y, isIgnored) {
	const frame = viewport.getFrame();
	const ray = createScreenRay(frame, x, y);
	const hit = viewport.getPicker().pick(ray, isIgnored);
	if (hit !== null) {
		return { point: hit.point, normal: hit.normal };
	}
	const point = intersectRayPlane(ray, ZERO_VECTOR, [0, 1, 0]);
	if (point !== null && ray.direction[1] < 0 && System.Math.hypot(...subtractVector(point, ray.origin)) < frame.distance * 20) {
		return { point: point, normal: [0, 1, 0] };
	}
	return { point: addVector(ray.origin, scaleVector(ray.direction, frame.distance)), normal: [0, 1, 0] };
}

//==============================================================================
// 상자가 표면에 닿게 띄울 자리. (선 채로, 표면의 바깥쪽으로 밀어 파고들지 않게)
//==============================================================================
/**
 * @param { { point: Array<number>, normal: Array<number> } } surface - 표면.
 * @param { object | null } bounds - 물체 좌표의 상자. (없으면 원점을 붙인다)
 * @param { Array<number> } rotation - 돌림.
 * @param { Array<number> } scale - 크기.
 * @param { object } snap - 붙이기 설정.
 * @returns { Array<number> } 자리.
 */
export function readRestPosition(surface, bounds, rotation, scale, snap) {
	let point = surface.point;
	if (snap.isMoveSnapped && snap.moveStep > 0) {
		// 표면을 따라서만 칸에 맞춘다. (표면에서 뜨지 않게)
		const snapped = point.map((value) => System.Math.round(value / snap.moveStep) * snap.moveStep);
		point = subtractVector(snapped, scaleVector(surface.normal, dotVector(subtractVector(snapped, point), surface.normal)));
	}
	if (bounds === null) {
		return point;
	}
	const matrix = composeMatrix(ZERO_VECTOR, rotation, scale);
	const depth = System.Math.min(...readBoundsCornerList(bounds).map((corner) => dotVector(transformPoint(matrix, corner), surface.normal)));
	return addVector(point, scaleVector(surface.normal, -depth));
}


//==============================================================================
// 물체의 몸통을 잡아 표면을 따라 옮기기. (바닥이나 다른 물체 위에 붙는다)
//==============================================================================
export class SurfaceDragTool extends ViewportTool {
	/** @private @type { object | null } */ #drag;

	getName() {
		return "surface";
	}

	/**
	 * @param { object } pointer - 누른 자리.
	 * @param { string } id - 잡은 물체의 번호표.
	 */
	begin(pointer, id) {
		const viewport = this.getViewport();
		const document = viewport.getDocument();
		const isDuplicated = pointer.isAlt;
		document.beginInteraction(isDuplicated ? "duplicate" : "tool.move");
		if (isDuplicated) {
			viewport.duplicateForDrag();
		}
		const idList = viewport.readMovableIdList();
		const data = document.getData();
		const layout = document.getLayout();
		const nameList = idList.filter((entry) => entry.startsWith("object:")).map((entry) => entry.slice(7));
		const leadId = isDuplicated || !idList.includes(id) ? idList[idList.length - 1] : id;
		const lead = readPlacement(data, layout, leadId, viewport.readBounds);
		const picker = viewport.getPicker();
		const bounds = leadId.startsWith("object:") ? picker.getBranchBounds([leadId.slice(7)]) : null;
		// 잡은 물체의 상자를 원점에 둔 것. (돌림과 크기까지 셈한 월드의 상자라 다시 돌리지 않는다)
		const offsetBounds = bounds !== null ? { minimum: subtractVector(bounds.minimum, lead.position), maximum: subtractVector(bounds.maximum, lead.position) } : null;
		this.#drag = {
			data: data, isDuplicated: isDuplicated, lead: lead, bounds: offsetBounds, ignoredNameSet: new System.Set(nameList.flatMap((name) => layout.readBranchNameList(name))),
			placementTable: new System.Map(idList.map((entry) => [entry, readPlacement(data, layout, entry, viewport.readBounds)])),
			// 잡은 점과 물체의 밑이 어긋난 만큼 화면에서 덜어 낸다.
			grab: this.#readGrabOffset(pointer, lead, offsetBounds),
		};
		return true;
	}

	#readGrabOffset(pointer, lead, bounds) {
		const base = bounds !== null ? addVector(lead.position, [0, bounds.minimum[1], 0]) : lead.position;
		const projected = projectPoint(this.getViewport().getFrame(), base);
		return projected !== null ? [projected.x - pointer.x, projected.y - pointer.y] : [0, 0];
	}

	pointerMove(pointer) {
		const drag = this.#drag;
		const viewport = this.getViewport();
		const snap = viewport.getSnapSettings();
		const surface = findSurface(viewport, pointer.x + drag.grab[0], pointer.y + drag.grab[1], (name) => drag.ignoredNameSet.has(name));
		const position = readRestPosition(surface, drag.bounds, [0, 0, 0, 1], ONE_VECTOR, { ...snap, isMoveSnapped: snap.isMoveSnapped !== pointer.isCommand });
		const delta = subtractVector(position, drag.lead.position);
		const changeTable = new System.Map(System.Array.from(drag.placementTable, ([id, placement]) => [id, { position: addVector(placement.position, delta) }]));
		viewport.getBaseLayout().setData(drag.data);
		viewport.getDocument().preview(writePlacements(drag.data, viewport.getBaseLayout(), changeTable, viewport.readBounds));
	}

	pointerUp() {
		const label = this.#drag.isDuplicated ? "duplicate" : "tool.move";
		this.#drag = null;
		this.getViewport().getDocument().commitInteraction(label);
	}

	cancel() {
		this.#drag = null;
		this.getViewport().getDocument().cancelInteraction();
	}
}


//==============================================================================
// 꼭짓점끼리 붙이기. (V 를 누르고 있는 동안, 고른 것의 꼭짓점을 잡아 다른 물체의 꼭짓점에)
//==============================================================================
export class VertexTool extends ViewportTool {
	/** @private @type { Array<number> | null } */ #hoveredPoint;
	/** @private @type { object | null } */ #drag;

	/**
	 * @param { SceneViewport } viewport - 씬 화면.
	 */
	constructor(viewport) {
		super(viewport);
		this.#hoveredPoint = null;
		this.#drag = null;
	}

	getName() {
		return "vertex";
	}

	getCursor() {
		return "crosshair";
	}

	#readSelectedNameList() {
		const viewport = this.getViewport();
		const layout = viewport.getDocument().getLayout();
		return viewport.readMovableIdList().filter((id) => id.startsWith("object:")).flatMap((id) => layout.readBranchNameList(id.slice(7)));
	}

	hover(pointer) {
		const viewport = this.getViewport();
		this.#hoveredPoint = viewport.getPicker().findNearestVertex(this.#readSelectedNameList(), (point) => projectPoint(viewport.getFrame(), point), pointer.x, pointer.y, 60, createScreenRay(viewport.getFrame(), pointer.x, pointer.y));
	}

	pointerDown(pointer) {
		this.hover(pointer);
		if (this.#hoveredPoint === null) {
			return false;
		}
		const viewport = this.getViewport();
		const document = viewport.getDocument();
		document.beginInteraction("tool.move");
		const data = document.getData();
		const selectedNameSet = new System.Set(this.#readSelectedNameList());
		this.#drag = {
			data: data, point: this.#hoveredPoint, targetPoint: null, selectedNameSet: selectedNameSet,
			placementTable: new System.Map(viewport.readMovableIdList().map((id) => [id, readPlacement(data, document.getLayout(), id, viewport.readBounds)])),
		};
		return true;
	}

	pointerMove(pointer) {
		const drag = this.#drag;
		const viewport = this.getViewport();
		const frame = viewport.getFrame();
		const layout = viewport.getDocument().getLayout();
		const nameList = layout.getObjects().map((object) => object.name).filter((name) => !drag.selectedNameSet.has(name) && layout.isShown(name) && viewport.isNearScreenPoint(name, pointer.x, pointer.y, VERTEX_REACH));
		drag.targetPoint = viewport.getPicker().findNearestVertex(nameList, (point) => projectPoint(frame, point), pointer.x, pointer.y, VERTEX_REACH, createScreenRay(frame, pointer.x, pointer.y));
		const normal = normalizeVector(scaleVector(frame.forward, -1));
		const freePoint = intersectRayPlane(createScreenRay(frame, pointer.x, pointer.y), drag.point, normal);
		const nextPoint = drag.targetPoint !== null ? drag.targetPoint : freePoint;
		if (nextPoint === null) {
			return;
		}
		const delta = subtractVector(nextPoint, drag.point);
		this.#hoveredPoint = nextPoint;
		const changeTable = new System.Map(System.Array.from(drag.placementTable, ([id, placement]) => [id, { position: addVector(placement.position, delta) }]));
		viewport.getBaseLayout().setData(drag.data);
		viewport.getDocument().preview(writePlacements(drag.data, viewport.getBaseLayout(), changeTable, viewport.readBounds));
	}

	pointerUp() {
		this.#drag = null;
		this.getViewport().getDocument().commitInteraction("tool.move");
	}

	cancel() {
		if (this.#drag !== null) {
			this.#drag = null;
			this.getViewport().getDocument().cancelInteraction();
		}
	}

	draw(context) {
		const projected = this.#hoveredPoint !== null ? projectPoint(this.getViewport().getFrame(), this.#hoveredPoint) : null;
		if (projected === null) {
			return;
		}
		const isAttached = this.#drag !== null && this.#drag.targetPoint !== null;
		context.beginPath();
		context.rect(projected.x - 6, projected.y - 6, 12, 12);
		context.lineWidth = 4;
		context.strokeStyle = "rgba(0,0,0,0.5)";
		context.stroke();
		context.lineWidth = 2;
		context.strokeStyle = isAttached ? "#ffd873" : "#ffffff";
		context.stroke();
	}
}
