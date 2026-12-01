import json
import networkx as nx

with open("afis-backend/src/config/hubs.json", "r") as f:
    hubs_data = json.load(f)

G = nx.Graph()
for h in hubs_data["stations"]:
    G.add_node(h["name"], code=h["code"], capacity=h["yardCapacity"])

for c in hubs_data["verifiedCorridors"]:
    G.add_edge(c["from"], c["to"], weight=c["distanceKm"])

print(f"Nodes: {G.number_of_nodes()}, Undirected corridors: {G.number_of_edges()}, Directed edges: {G.number_of_edges()*2}")

# 1. Baseline route Mumbai to Delhi
baseline_path = nx.shortest_path(G, source="Mumbai", target="Delhi", weight="weight")
baseline_dist = nx.shortest_path_length(G, source="Mumbai", target="Delhi", weight="weight")
print(f"Baseline shortest path: {' -> '.join(baseline_path)} = {baseline_dist} km")
for u, v in zip(baseline_path[:-1], baseline_path[1:]):
    print(f"  {u} - {v}: {G[u][v]['weight']} km")

# 2. Blocked Mumbai-Surat
G_detour = G.copy()
G_detour.remove_edge("Mumbai", "Surat")
detour_path = nx.shortest_path(G_detour, source="Mumbai", target="Delhi", weight="weight")
detour_dist = nx.shortest_path_length(G_detour, source="Mumbai", target="Delhi", weight="weight")
print(f"\nDetour shortest path: {' -> '.join(detour_path)} = {detour_dist} km")
for u, v in zip(detour_path[:-1], detour_path[1:]):
    print(f"  {u} - {v}: {G_detour[u][v]['weight']} km")

diff = detour_dist - baseline_dist
d_link = G["Mumbai"]["Surat"]["weight"]
m_star = 1.0 + (diff / d_link)
print(f"\nDifference: {detour_dist} - {baseline_dist} = {diff} km (+{diff/baseline_dist*100:.2f}%)")
print(f"Blocked link distance d_link (Mumbai-Surat): {d_link} km")
print(f"Analytical threshold m* = 1 + ({diff} / {d_link}) = {m_star:.3f}")

