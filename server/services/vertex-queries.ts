const resourceFragments = `fragment ResourceFragment on ResourceMetadata {
  ...CreatorColumnResourceMetadadata
  ...LastModifiedColumnResourceMetadata
  ...ResourceColumnResourceMetadata
  openUrl
  resource {
    _id
  }
  _id
}
fragment CreatorColumnResourceMetadadata on ResourceMetadata {
  created {
    user {
      ...PrincipalAnchorPrincipal
      _id
    }
  }
  _id
}
fragment LastModifiedColumnResourceMetadata on ResourceMetadata {
  modified {
    time
  }
  _id
}
fragment ResourceColumnResourceMetadata on ResourceMetadata {
  ...Resource
  ...ResourceFavoriteMetadata
  openUrl
  _id
}
fragment PrincipalAnchorPrincipal on Principal {
  id
  ... on Group {
    name
  }
  ... on User {
    fullName
    username
  }
  _id
}
fragment Resource on ResourceMetadata {
  ...ResourceIconResource
  ...ResourceNameResource
  ...ResourcePathResource
  ...EssentialAnnotationsResource
  _id
}
fragment ResourceFavoriteMetadata on ResourceMetadata {
  favorited
  rid
  _id
}
fragment ResourceIconResource on ResourceMetadata {
  rid
  statusInfo {
    __typename
  }
  trashedStatus
  type {
    iconName
  }
  _id
}
fragment ResourceNameResource on ResourceMetadata {
  alias
  name
  openUrl
  permissions {
    canOpenLink
    _id
  }
  rid
  _id
}
fragment ResourcePathResource on ResourceMetadata {
  ...PathSegmentResource
  ancestors {
    name
    rid
    _id
    ... on ResourceMetadata {
      ...PathSegmentResource
    }
  }
  path
  _id
}
fragment EssentialAnnotationsResource on ResourceMetadata {
  ...TrashedOrDeprecatedTagResource
  autosaved
  _id
}
fragment PathSegmentResource on ResourceMetadata {
  name
  openUrl
  permissions {
    canOpenLink
    _id
  }
  rid
  _id
}
fragment TrashedOrDeprecatedTagResource on ResourceMetadata {
  ...DeprecationStatusInfo
  rid
  trashedStatus
  _id
}
fragment DeprecationStatusInfo on ResourceMetadata {
  statusInfo {
    ... on DeprecatedResourceStatus {
      deprecateBy
      description
      alternativeResources {
        resource {
          ...ResourceNameResource
          ...ResourceIconResource
          _id
        }
      }
      contact {
        id
        _id
        ...PrincipalAnchorPrincipal
      }
    }
  }
  _id
}`;

export const vertexQueries: Record<string, string> = {
	"20b2907d591c9d13b45eb50094549ce75276ae55f4a5d8c9ed72c87f8ed549ca:LandingTabQuery": `query LandingTabQuery {
  ...VertexResourceTypeAggregationFragment
}
fragment VertexResourceTypeAggregationFragment on Query {
  resourceAggregation(
    filter: {types: [VERTEX_GRAPH, VERTEX_GRAPH_POINTER, VERTEX_GRAPH_TEMPLATE, VERTEX_SEARCH_AROUND]}
  ) {
    types {
      ...ResourceTypeAggregationBucketFragment
    }
  }
}
fragment ResourceTypeAggregationBucketFragment on ResourceTypeAggregationBucket {
  count
  resourceType
}`,
	"3b57a83e90dd770a42528fea23b68828a0526a996e553c02384b1d48d8976b15:FavoritesQuickAccessResourceCardsQuery": `query FavoritesQuickAccessResourceCardsQuery {
  favorites {
    ...ResourceFragment
  }
}
${resourceFragments}`,
	"3b57a83e90dd770a42528fea23b68828a0526a996e553c02384b1d48d8976b15:RecentsQuickAccessResourceCardsQuery": `query RecentsQuickAccessResourceCardsQuery($numRecentsToFetch: Int!) {
  recents(limit: $numRecentsToFetch) {
    recent {
      ...ResourceFragment
    }
  }
}
${resourceFragments}`,
	"3b57a83e90dd770a42528fea23b68828a0526a996e553c02384b1d48d8976b15:searchVertexGraphResourcesQuery": `query searchVertexGraphResourcesQuery($userId: String!, $sortBy: ResourceSearchSortField!) {
  searchResourcesV2(
    filter: {types: [VERTEX_GRAPH], createdByUserIds: [$userId]}
    pageSize: 500
    sort: {direction: DESCENDING, field: $sortBy}
  ) {
    results {
      resource {
        ...ResourceFragment
        _id
      }
    }
  }
}
${resourceFragments}`,
};
